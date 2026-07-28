# WebSocket 宠物事件协议 v2

本文记录 `src/network-manager.js` 当前实际接受和发送的协议，不是未来房间协议。传输为 WebSocket 文本帧，负载是 JSON；服务端关闭压缩并把单连接 `maxPayload` 设为 3 MiB。

## 范围和信任模型

- 每个应用既可以监听 WebSocket，也可以主动连接多个地址。
- 入站监听方充当轻量中继，保存每只宠物最后一个快照并向其他入站连接广播。
- 宠物所有者是状态和物理权威端。
- 没有账号、令牌、房间、密码、TLS 强制或公网反作弊。
- `userId`/`petId` 是本机首次启动生成并保存在 Electron `userData/network-identity.json` 的 UUID，不是经过认证的身份。

## 会话时序

```mermaid
sequenceDiagram
    participant C as 连接方
    participant H as 监听方
    participant R as 其他入站连接

    C->>H: hello
    H-->>C: 已缓存的 pet.snapshot（每只宠物一条）
    C->>H: pet.snapshot
    H-->>R: pet.snapshot
    C->>H: pet.interaction
    H-->>R: pet.interaction
    C-xH: WebSocket 断开
    H-->>R: pet.remove
```

入站连接必须先发送有效 `hello`。无身份的连接发送其他消息会被忽略；协议版本或必要身份字段错误的 `hello` 会以关闭码 `1008` 和原因 `invalid-hello` 断开。

## 消息外层

当前实现识别四种 `type`：

| 类型 | 方向 | 作用 |
| --- | --- | --- |
| `hello` | 连接方 → 监听方 | 协议协商、声明身份、传递首次素材 |
| `pet.snapshot` | 双向 | 同步某只宠物的最新公开状态 |
| `pet.remove` | 监听方 → 客户端 | 通知某只入站宠物断开 |
| `pet.interaction` | 双向 | 发送 `punch` 或 `heart` 离散互动 |

未知类型被忽略。不能解析的 JSON 也被静默忽略。

## `hello`

```json
{
  "type": "hello",
  "protocolVersion": 2,
  "userId": "8d92...",
  "petId": "pet-8d92...",
  "displayName": "Alice-Mac",
  "asset": {
    "hash": "sha256-hex-or-other-stable-id",
    "mimeType": "image/png",
    "dataUrl": "data:image/png;base64,...",
    "profile": {
      "version": 1,
      "name": "愤怒小橙鸟"
    }
  }
}
```

强制检查：

- `protocolVersion === 2`
- `userId` 和 `petId` 是字符串

`displayName` 被转换为字符串并截断至 40 个字符。素材无效时不会拒绝握手，而是把素材记为 `null`。

素材有效条件：

- `hash` 和 `dataUrl` 是字符串。
- Data URL MIME 为 `image/png`、`image/jpeg` 或 `image/webp`。
- `dataUrl.length < 1,200,000`。
- 可选 `profile` 是对象；可选版本可转为有限数字，可选名称是字符串。

`mimeType` 字段本身当前不参与接收校验，实际类型由 Data URL 前缀决定。

## `pet.snapshot`

线上实际格式具有 `pet` 包装层：

```json
{
  "type": "pet.snapshot",
  "pet": {
    "protocolVersion": 2,
    "petId": "pet-8d92...",
    "ownerId": "8d92...",
    "displayName": "Alice-Mac",
    "seq": 1842,
    "sentAt": 1785200000000,
    "state": "fly-fall-right",
    "stateAgeMs": 230,
    "direction": 1,
    "rotation": 0.14,
    "space": {
      "coordinateVersion": 2,
      "displayIndex": 0,
      "displayRole": "primary",
      "displayWidth": 1920,
      "displayHeight": 1080,
      "petWidth": 78,
      "petHeight": 84,
      "u": 0.32,
      "v": 0.78,
      "velocityU": 0.18,
      "velocityV": 0.41
    },
    "topology": {
      "virtualWidth": 3840,
      "virtualHeight": 1080,
      "displays": [
        {
          "index": 0,
          "role": "primary",
          "width": 1920,
          "height": 1080,
          "scaleFactor": 1
        }
      ]
    },
    "asset": {
      "hash": "...",
      "mimeType": "image/png",
      "dataUrl": "data:image/png;base64,...",
      "profile": {
        "version": 1,
        "name": "愤怒小橙鸟"
      }
    }
  }
}
```

网络层当前只强制检查：

- `pet` 是对象。
- `petId`、`ownerId` 和 `state` 是字符串。
- `seq` 可转为有限数字。
- `space` 存在，`space.u` 与 `space.v` 可转为有限数字。

对入站客户端还会检查：

- `ownerId === hello.userId`
- `petId === hello.petId`

`direction`、`rotation`、`sentAt`、`stateAgeMs`、速度、拓扑和状态枚举目前没有严格校验。渲染层会把 `u/v` 夹在 `[0, 1]`，把缺失或非法速度当作 0。

### 顺序和素材

- 监听方为每只宠物保留最后快照。
- 新快照的 `seq` 小于已保存值时被丢弃。
- `seq` 相等时，只有携带不同且有效素材哈希的快照可通过。
- 主动连接方和渲染层要求 `seq` 严格大于当前远程副本；旧值被丢弃。
- `hello.asset` 用作素材缓存。首次广播某只宠物时包含素材，后续高频广播通常移除 `asset`。
- `setAsset()` 会用当前序号主动广播带新素材的快照；相同序号通过“素材哈希变化”规则被监听方接受。

### 坐标

`coordinateVersion: 2` 的 `u/v` 相对于“显示器尺寸减去宠物可见碰撞轮廓”的可移动矩形，而不是绝对像素或整个屏幕中心范围：

```text
x = travel.minX + u × travel.width
y = travel.minY + v × travel.height
vx = velocityU × travel.width
vy = velocityV × travel.height
```

接收端把每只远程宠物固定映射到当前选择的显示器。旧快照没有 `coordinateVersion >= 2` 时，会按完整显示器宽高映射，再收紧到可移动范围。

## `pet.interaction`

```json
{
  "type": "pet.interaction",
  "event": {
    "eventId": "UUID",
    "action": "heart",
    "targetPetId": "pet-target",
    "actorPetId": "pet-actor",
    "actorOwnerId": "owner-actor",
    "sentAt": 1785200000000
  }
}
```

有效条件：

- `eventId`、`targetPetId`、`actorPetId`、`actorOwnerId` 是字符串。
- `action` 是 `punch` 或 `heart`。
- 入站发送者还必须满足 `actorOwnerId === hello.userId` 且 `actorPetId === hello.petId`。

`sentAt` 当前不参与校验或排序。每个管理器保存最近的互动 ID 以去重；超过 500 个时删除最早项，收缩到约 350 个。

路由优先使用目标宠物的已知入站或出站连接；找不到路由时向全部连接广播。目标所有者收到事件后：

- `heart`：进入正式 `heart` 状态并生成爱心粒子。
- `punch`：根据攻击者相对位置选择 `punched-left/right`，设置击飞速度。

这些正式状态再由后续 `pet.snapshot` 向其他节点同步。

## `pet.remove`

```json
{
  "type": "pet.remove",
  "petId": "pet-8d92..."
}
```

监听方在一个已完成 `hello` 的入站连接断开时：

1. 删除其最后快照和路由。
2. 向其他入站连接广播 `pet.remove`。
3. 通知本机渲染层删除远程宠物。

主动连接断开时，本机删除所有通过该 URL 学到的远程宠物。当前协议没有离线保留或断线恢复令牌。

## 内部 IPC 事件

WebSocket 协议之外，Electron 通过 preload 暴露以下内部通道：

| IPC | 方向 | 用途 |
| --- | --- | --- |
| `network:pet-snapshot` | renderer → main | 发布本机快照 |
| `network:send-interaction` | renderer → main | 请求发送互动 |
| `network:remote-pet` | main → renderer | 交付远程快照和本机显示器分配 |
| `network:remote-pet-removed` | main → renderer | 删除远程副本 |
| `network:pet-interaction` | main → renderer | 应用互动 |

这些是进程内部实现，不属于跨设备兼容协议。

## 安全限制

当前实现只能用于可信局域网：

- 身份可自行声明，没有认证或授权。
- `ws://` 明文可用且默认如此。
- 没有消息速率限制、连接数限制或互动权限。
- 校验没有覆盖所有数值范围和状态枚举。
- 图片虽限制格式和大小，但没有服务端重新编码。
- 入站监听绑定 `0.0.0.0`。

若实现中心房间服务器，应使用独立的领域命令/事件模型，再由 WebSocket、HTTP 或其他传输适配器编码；房间密码只传给验证接口并保存为强哈希，宠物角色应由服务端根据账号和 `petId` 验证，而不是相信客户端提交的完整属性。

## 兼容性规则

修改线上消息格式时：

1. 可选字段优先保持向后兼容。
2. 破坏兼容时升级 `PROTOCOL_VERSION`。
3. 同步更新 `scripts/mock-client.js` 和 `scripts/network-smoke.js`。
4. 为新字段增加明确的运行时校验与上下限。
5. 状态枚举变化同步 `docs/STATE_MACHINE.md`。
6. 运行 `npm run check && npm test && npm run test:network`。
