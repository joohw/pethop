# PetHop 局域网发现与 WebSocket 宠物事件协议 v21

本文记录 `src/network-manager.js` 当前实际接受和发送的协议。设备可通过 UDP 自动发现或由用户输入局域网地址，再使用 WebSocket 文本帧交换 JSON；WebSocket 协商压缩并把单连接 `maxPayload` 设为 14 MiB，以容纳 10 MiB 目录式宠物包 bundle 的 Base64 握手。解码后的素材仍单独执行 10 MiB/2 MiB 限制。

公网部署由 `server/cloudflare/` 的 API Worker 接收登录、R2 素材和房间请求，并把 `/v1/rooms/{roomId}` 路由到与该 `roomId` 一一对应的 Durable Object；`server/main-server/` 与 `server/room-server/` 保留为本地开发和回滚用的 Node.js 兼容实现。两种实现都必须保持同一套协议 v21。无密码房间允许使用裸房间地址；带密码房间先在 HTTP API 校验密码，再通过 `/v1/rooms/{roomId}?ticket=...` 接收短期签名票据。每个房间最多接受 16 个已完成 `hello` 的唯一 `petId`；同一 `petId` 的替换连接不额外占位。协议 v16 把 Runner 静态障碍迁移为 `seed + world chunk` 的确定性世界；协议 v17 把 Runner 左右移动的世界速度、方向和按键保持状态纳入 actor state；协议 v18 加入角色自己的 Camera 换轨偏移与阵亡过渡起点；协议 v19 将世界场景抓取统一为素材 anchor 的世界坐标与 grid UV；协议 v20 要求桌面抓取的 `stop` 自带松手当刻的最终 `space`；协议 v21 新增远程桌面弹弓的 `slingshot` 分阶段互动。v20 及更早客户端会因 `hello.protocolVersion` 不匹配收到 `1008 invalid-hello`，不会进入兼容分支。

## 范围和信任模型

- 每个应用自动监听固定 WebSocket 端口 `17654`，同时在 UDP `17655` 上发现同一局域网内的 PetHop。
- 局域网页允许用户点击自动发现的设备，或输入裸 IP、主机名及完整 `ws://` / `wss://` 地址；未显式指定端口时使用 `17654`。宠联网开发直连框收到不含 `/v1/rooms/` 的地址时也路由到同一局域网连接入口；房间服务签发的完整地址继续按宠联网处理，无密码房间只需房间路径，带密码房间必须包含短期票据。
- `PetRelayServer` 是无宠物身份的轻量中继，按 `petId` 分开保存素材、最后快照和场景姿态并向其他连接广播。
- 服务机器上的宠物通过回环 WebSocket 作为普通客户端接入中继，不存在“服务端宠物”专用发布或素材回退路径。
- 宠物所有者是状态和物理权威端。
- 局域网中继没有账号、令牌、房间、密码、TLS 强制或公网反作弊；宠联网的房间、密码和短期票据由 HTTP/房间服务处理，不新增 WebSocket 外层消息类型。
- `userId`/`petId` 是本机首次启动生成并保存在 Electron `userData/network-identity.json` 的 UUID，不是经过认证的身份。

## 局域网自动发现

应用启动后在 `0.0.0.0:17654` 自动监听 WebSocket，并每 2.5 秒向组播地址 `239.255.176.54:17655` 和广播地址 `255.255.255.255:17655` 发送发现消息：

```json
{
  "type": "pethop.discovery",
  "discoveryVersion": 1,
  "protocolVersion": 21,
  "userId": "8d92...",
  "petId": "pet-8d92...",
  "displayName": "Alice-Mac",
  "port": 17654,
  "requestReply": true
}
```

接收规则：

- `discoveryVersion` 和 `protocolVersion` 必须与本机一致。
- 忽略本机 `userId`、非法端口和格式不完整的消息。
- WebSocket 地址使用 UDP 数据包来源 IP 与消息中的固定监听端口组合，不接受消息提供任意主机名。
- 周期广播和组播携带 `requestReply: true`。接收方会向 UDP 数据包来源 IP 和端口单播一次 `requestReply: false` 的发现回应；回应不会再次触发回应。该机制用于绕过 Windows 多网卡、VPN 或虚拟网卡造成的单向广播问题。
- 发现消息只更新“附近设备”列表，不会自动建立 WebSocket。`protocolVersion` 与本机 `PROTOCOL_VERSION` 不同的设备仍会显示，但会被标记为通信协议不兼容且不能连接；应用补丁版本不参与判断。用户点击兼容设备的“连接”按钮后，主进程根据已发现记录中的来源 IP 建立连接；选择另一台远端服务器前会关闭原远端出站连接，点击“退出”会关闭该设备对应的入站和出站连接。
- 设备超过 10 秒没有再次广播时从“附近设备”列表移除。用户建立的局域网出站 WebSocket 在非主动断线后按退避间隔自动重连；自动发现连接每次重试优先采用目标设备最近一次广播的地址，手动地址连接复用规范化后的原地址。主动断开、退出房间、切换服务器或关闭网络服务会取消重连。
- UDP 发现信息未经认证，因此仅适用于可信局域网。防火墙或路由器禁用广播/组播时，设备可能无法互相发现。

## 会话时序

```mermaid
sequenceDiagram
    participant C as 任意宠物客户端
    participant H as 无身份中继
    participant R as 其他宠物客户端

    C->>H: hello
    H-->>C: 已缓存的 pet.snapshot（每只宠物一条）
    C->>H: pet.snapshot
    H-->>C: room.frame（包含所有成员的最新状态）
    H-->>R: room.frame（包含所有成员的最新状态）
    C->>H: pet.interaction
    H-->>R: pet.interaction
    C-xH: WebSocket 断开
    H-->>R: pet.remove
```

入站连接必须先发送有效 `hello`。无身份的连接发送其他消息会被忽略；协议版本或必要身份字段错误的 `hello` 会以关闭码 `1008` 和原因 `invalid-hello` 断开。桌面客户端收到该关闭原因后将它视为不可重试的通信协议不兼容错误，在管理中心提示用户让两端使用相同 `PROTOCOL_VERSION`；`package.json` 的应用补丁版本不参与握手校验。

WebSocket 双方使用协议控制帧 `ping` / `pong` 检测半断开连接；心跳不新增 JSON 外层消息类型，也不改变协议版本。桌面端的宠联网和局域网出站连接共用同一个内存连接会话与退避重连流程：局域网自动发现连接优先采用最近广播的地址，局域网手动连接与无密码宠联网房间复用原地址，带密码房间重新签发票据；主动退出则取消对应重连。

应用消息必须使用 UTF-8 JSON 文本帧。局域网 Node 中继和 Cloudflare 房间收到二进制帧时都以 `1003 text-json-required` 关闭，桌面客户端忽略服务端发来的二进制帧，避免在运行时把大二进制消息缓冲后继续保持连接；文本帧另受 14 MiB 上限和各消息类型更小的结构/持久化上限约束。

## 消息外层

当前实现识别七种 `type`：

| 类型 | 方向 | 作用 |
| --- | --- | --- |
| `hello` | 连接方 → 监听方 | 协议协商、声明身份、传递首次素材 |
| `pet.snapshot` | 双向 | 同步某只宠物的最新公开状态 |
| `pet.pose` | 双向 | 同步场景控制的公开角色姿态，不要求接收端进入该场景 |
| `room.frame` | 监听方 → 客户端 | 批量下发一个刷新窗口内所有成员的最新快照和姿态 |
| `pet.remove` | 监听方 → 客户端 | 通知某只入站宠物断开 |
| `pet.interaction` | 双向 | 发送 `punch`、`heart`、`grab` 或 `slingshot` 互动 |
| `game.event` | 双向 | 传递独立游戏会话的生命周期、输入和状态事件 |

未知类型被忽略。不能解析的 JSON 也被静默忽略。

## `hello`

```json
{
  "type": "hello",
  "protocolVersion": 21,
  "userId": "8d92...",
  "petId": "pet-8d92...",
  "displayName": "Alice-Mac",
  "asset": {
    "hash": "64-character-lowercase-sha256",
    "mimeType": "application/zip",
    "assetId": "pet-assets/sha256/ab/abcdef...zip",
    "profile": {
      "formatVersion": 4,
      "id": "orange-owl",
      "name": "橘团",
      "defaultAnimation": "idle",
      "states": {
        "idle": {
          "animation": {
            "frames": [
              {
                "image": "./states/idle/000.webp",
                "collider": { "type": "ellipse", "radiusX": 0.34, "radiusY": 0.41, "offsetX": 0, "offsetY": 0.04 }
              },
              {
                "image": "./states/idle/001.webp",
                "collider": { "type": "polygon", "points": [{ "x": -0.3, "y": -0.4 }, { "x": 0.3, "y": -0.4 }, { "x": 0.35, "y": 0.4 }, { "x": -0.35, "y": 0.4 }] }
              }
            ],
            "fps": 4,
            "playback": "loop"
          },
          "transitions": ["move-right"]
        },
        "move-right": {
          "animation": {
            "frames": [{
              "image": "./states/move-right/000.webp",
              "collider": { "type": "ellipse", "radiusX": 0.38, "radiusY": 0.36, "offsetX": 0, "offsetY": 0.08 }
            }],
            "fps": 10,
            "playback": "loop"
          },
          "transitions": ["idle"]
        }
      }
    }
  }
}
```

强制检查：

- `protocolVersion === 21`
- `userId` 必须是 1–100 字符的字符串；`petId` 必须匹配 `[A-Za-z0-9][A-Za-z0-9._-]{0,63}`。空 ID、超长 ID 或非法字符会以 `1008 invalid-hello` 拒绝，不能占用或绕过房间成员计数。

协议 9 接受 pethop v5 动作 profile，并继续接受 v4 目录帧与 v3 atlas。协议 8 及更早客户端会在 `hello` 阶段被明确拒绝，不进行降级解析。

`displayName` 会去除首尾空白并截断至 40 个字符。素材无效时不会拒绝握手，而是把素材记为 `null`。用户修改显示名称后，后续 `pet.snapshot` 或 `pet.pose` 可携带新名称；中继会更新该已认证连接的显示名称，并继续强制 `ownerId/petId` 与 `hello` 身份一致，因此无需新增消息类型或升级协议。

Cloudflare 公网房间要求连接在 10 秒内完成合法 `hello`，且只向已认证连接广播。相同 `petId` 的新连接完成认证后，旧连接会收到 `1008 connection-replaced`；旧客户端把它视为终止错误而不继续重连。这样重连可替换旧 socket，同时成员数仍按唯一 `petId` 计算。

本机宠物 ID 由应用创建并持久化，管理界面不提供修改入口。该 ID 不会随宠物包切换而变化。

素材有两种有效形态：

- 局域网内联素材：`hash` 和 `dataUrl` 是字符串。v4 使用 `application/zip`，上限 10 MiB；兼容的 v3 atlas 使用 `image/png`、`image/jpeg` 或 `image/webp`，上限 2 MiB。
- 宠联网 CDN 素材：`hash` 是 64 位小写 SHA-256，`mimeType` 为上述类型，`assetId` 必须严格等于由哈希和 MIME 派生的 `pet-assets/sha256/{前两位}/{hash}.{ext}`，并且不得携带 `dataUrl`。
- 为兼容只在快照中保留 `assetHash` 的旧房间节点，客户端可按内容寻址规则重建 v4 ZIP 引用，下载后仍必须校验 SHA-256，并从 bundle manifest 构建运行时 profile。
- 可选 `profile` 必须是合法 pethop v3/v4 配置。v4 的 `states[*].animation.frames[*]` 必须提供 bundle 内 `image` 和归一化逐帧 `collider`；碰撞体仅允许 ellipse 或 3–16 点的严格凸 polygon。

Electron 只根据控制面返回的受信任 R2 public base 拼接 `assetId`，不接受对端提交的任意下载 URL。下载结果按 MIME 限制为 2 MiB 或 10 MiB，并复核 SHA-256；v4/v5 bundle 还会在主进程校验 ZIP 路径、manifest 与帧引用，再把已物化的图片 Data URL 交给隔离 renderer 解码。

### 宠联网素材切换的原子发布

宠联网客户端始终保留最近一次已经成功上传并发布的 CDN 素材。在新的宠物素材完成上传之前，发往宠联网房间的 `pet.snapshot` 和 `pet.pose` 继续携带旧素材的 `assetHash`，不会提前宣布一个接收端尚无法下载的新哈希。上传完成并校验 CDN 引用后，所有者通过一条 `pet.snapshot` 同时发布新的 `assetHash` 与 `asset` 引用；接收端随后按内容哈希下载并切换素材。

内置宠物由控制面部署 workflow 按确定性 bundle 的 SHA-256 预上传，不再由每个客户端重复上传。客户端连接或切换前先通过 `GET /v1/assets/:hash?mimeType=...` 查询内容地址；线上已存在时直接复用 CDN 引用，仅在自定义素材或部署遗漏导致 hash 缺失时上传。
尚未提供查询端点的旧控制面会返回 HTTP 404；新客户端将该响应视为缓存未命中并回退到原有 `PUT`，以保持部署期间的兼容性。

房间创建、加入和票据响应包含当前在线宠物去重后的 `assets` 清单。客户端在发送 WebSocket `hello` 前，通过 `Promise.all` 并行下载并校验清单内所有未缓存素材；查询/上传自己的当前素材与房间清单请求并行执行。两组准备任务都成功后才建立房间连接。该调整不增加 WebSocket 消息类型；v11 只改变 v5 `asset.profile.actions` 的内部结构。

已在房间内的客户端通过新成员首次 `pet.snapshot` / `pet.pose` 所附的 CDN 引用自动下载其素材。下载最多尝试三次并指数退避；宠物离房或同一 `petId` 切换到新 hash 时，旧 hash 的后续重试与完成结果都会被取消或丢弃。

## `pet.snapshot`

线上实际格式具有 `pet` 包装层：

```json
{
  "type": "pet.snapshot",
  "pet": {
    "protocolVersion": 21,
    "petId": "pet-8d92...",
    "ownerId": "8d92...",
    "displayName": "Alice-Mac",
    "seq": 1842,
    "assetHash": "sha256-hex-content-id",
    "sentAt": 1785200000000,
    "state": "fly-fall-right",
    "stateAgeMs": 230,
    "direction": 1,
    "rotation": 0.14,
    "space": {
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
      "assetId": "pet-assets/sha256/ab/abcdef...png",
      "profile": {
        "version": 1,
        "name": "愤怒小橙鸟"
      }
    }
  }
}
```

弹弓飞行严格按水平速度正负公开 `fly-left` 或 `fly-right`，并发布 `walk` 一级移动动作；只有 `vx === 0` 时保持最近的 `direction`，侧边反弹后随水平速度换向。旧端可能发送的 `fly-up` / `fly-down` 仍可作为普通字符串状态接收，但本机不再产生。速度降到停止阈值后，所有者发布 `sling-moving` 快照，并以 `walk` 一级动作走回本机弹射锚点；抵达后发布 `idle`。锚点仍是所有者本地状态，不发送独立弹弓坐标。

网络层当前只强制检查：

- `pet` 是对象。
- `petId`、`ownerId` 和 `state` 是字符串。
- 自协议 3 起发送端始终提供 `assetHash`；接收端仍允许缺失。存在时必须是 1–128 字符的字符串。
- `seq`、`space.u` 与 `space.v` 必须是有限数字或非空数字字符串；`null`、空字符串和布尔值不会被当作 `0`。
- `space` 必须存在。
- 去掉 `asset` 后的宠物状态按 UTF-8 JSON 计不超过 8 KiB；中继拒绝超限状态，避免未知字段造成缓存放大。

对入站客户端还会检查：

- `ownerId === hello.userId`
- `petId === hello.petId`

`direction`、`rotation`、`sentAt`、`stateAgeMs`、速度、拓扑和状态枚举目前没有严格校验。渲染层会把 `u/v` 夹在 `[0, 1]`，把缺失或非法速度当作 0。

### 顺序和素材

- 监听方为每只宠物保留最后快照。
- renderer 根据状态和运动变化发布：活跃弹射或游戏最快 50 ms、普通移动最快 80 ms、其他反应最快 100 ms；状态切换和拓扑变化立即发布，静止状态最长 2 秒补一帧关键帧。
- `topology` 只在首次快照或显示器配置变化时发送；主进程和中继会把最近拓扑合并到后续缓存状态，因此迟加入者仍能收到完整拓扑。
- 中继以 50 ms 为状态刷新窗口，同一宠物在窗口内的多条 `pet.snapshot` 或 `pet.pose` 只保留最新一条。所有不携带完整素材的最新状态合并为一个公共 `room.frame`，向包括状态发送者在内的每条已完成 `hello` 的连接各发送一次；未认证连接收不到任何广播。客户端必须忽略 `ownerId` 等于本机身份的回显。
- `room.frame.seq` 在单个中继生命周期内严格增加；客户端按连接保存最后批次序号，并忽略重复或倒退帧。WebSocket 重连后从新连接的第一个批次重新开始比较。
- 对 WebSocket 发送缓冲超过高水位的连接，中继可丢弃整个可被后续状态替代的 `room.frame`；`pet.interaction` 与 `game.event` 不按该规则丢弃。
- 每个约 50 ms 的 `pet.snapshot` 和 `pet.pose` 都携带当前 `assetHash`，但不重复携带图片本体。`assetHash` 是 v4 ZIP bundle 或 v3 atlas 的内容哈希，也是状态帧引用的素材 ID。同一刷新窗口内素材切换时，待发送的 `pet.pose` 会同步替换其 `assetHash` 与内嵌 `asset`，两者必须指向同一内容哈希。
- 状态通道和素材通道独立排序：状态只有在 `seq` 严格增加时更新；素材只在有效 `asset.hash` 改变时更新。
- 携带新素材的旧序号快照可以更新素材缓存和 `assetHash`，但不得回滚服务端或渲染端的坐标、状态、动画进度与场景 tick。
- 接收端发现状态帧引用未知 `assetHash` 时保留旧皮肤并等待完整素材，不阻塞状态更新。
- `hello.asset` 进入按 `petId` 隔离的服务端素材引用缓存。首次广播某只宠物时包含引用，后续高频广播移除 `asset`。
- 宠联网连接前，客户端使用登录会话先调用控制面 `GET /v1/assets/{sha256}?mimeType=...`；仅在响应 `exists: false` 时调用 `PUT /v1/assets/{sha256}`。控制面重新计算上传内容哈希，并以不可变缓存头写入 R2；相同内容复用同一对象。Cloudflare 房间首次接受或切换 CDN 引用前会对对应 `assetId` 执行 R2 HEAD，不存在的引用会被剥离，不能污染房间资产清单；房间节点不接收和存储图片字节。
- Cloudflare 控制面对登录、创建房间、获取密码票据、素材读写、房间状态/密码删除和 WebSocket 升级实施应用内限流。次数超限返回 HTTP `429` 与 `{"error":"rate-limit-exceeded"}`；UTC 日上传字节额度耗尽返回 `{"error":"daily-upload-quota-exceeded"}`；两者均带 `Retry-After`。权威限流服务不可用时返回 HTTP `503` 与 `{"error":"abuse-protection-unavailable"}`，不会绕过保护继续访问 R2 或房间 Durable Object。上传的实际 body 长度必须等于 `Content-Length`。这些是 HTTP/升级入口错误，不新增 WebSocket 外层消息，也不提升协议版本。
- `setAsset()` 立即更新局域网素材；宠联网在 R2 上传完成后通过 `setPetnetAsset()` 使用最近快照广播一次引用。它的状态序号可以落后于场景姿态序号，因为接收端只应用其中的素材通道。
- 新连接完成 `hello` 后，中继重放缓存状态时只从对应 `petId` 的素材缓存补齐一次 `asset`；不会从服务机器的本机配置回退，后续约 50 ms 的 `pet.pose` 不重复发送素材。

### `room.frame`

```json
{
  "type": "room.frame",
  "seq": 42,
  "snapshots": [
    {
      "petId": "pet-a",
      "ownerId": "owner-a",
      "seq": 1730000000001,
      "state": "walk-right",
      "space": { "u": 0.4, "v": 0.7 },
      "assetHash": "sha256:..."
    }
  ],
  "poses": []
}
```

`room.frame` 只允许由中继发送，客户端提交该类型会被忽略。`seq` 是正安全整数；`snapshots` 与 `poses` 必须是数组，接收端分别按 `pet.snapshot` 和 `pet.pose` 的现有规则校验数组元素，每个数组最多接受 256 项。携带 `asset` 的快照不会进入批次，而是继续作为独立 `pet.snapshot` 可靠发送；离散互动、移除通知和游戏事件也不会等待房间刷新窗口。

pethop v5 的 `asset.profile.grid` 声明素材、锚点和碰撞体共用的 `192×208` 逻辑网格。`asset.profile.actions` 的每个动作都包含 `directions`，必须提供默认 `right`，并可显式提供最多八个方向。接收方优先使用目标方向；缺少左侧方向时水平镜像对应右侧方向（若无则镜像 `right`），其他缺失方向复用 `right` 而不旋转。像素与 ellipse offset 或 polygon 点序一起镜像。v4 状态 profile 与 v3 atlas 继续兼容。

`assetHash` 是可选字段：发送端在每个网络状态帧中提供它。它不是完整素材，也不随 Canvas 的本地渲染帧发送。

### 坐标

桌面 `space.u/v` 的唯一语义是相对于“显示器尺寸减去宠物可见碰撞轮廓”的可移动矩形，而不是绝对像素或整个屏幕中心范围：

```text
x = travel.minX + u × travel.width
y = travel.minY + v × travel.height
vx = velocityU × travel.width
vy = velocityV × travel.height
```

接收端把每只远程宠物固定映射到当前选择的显示器。桌面 `space` 不携带坐标版本字段，也不存在按完整显示器宽高解释坐标的旧版回退分支。

## `pet.interaction`

```json
{
  "type": "pet.interaction",
  "event": {
    "eventId": "UUID",
    "action": "grab",
    "targetPetId": "pet-target",
    "actorPetId": "pet-actor",
    "actorOwnerId": "owner-actor",
    "grabId": "UUID-per-drag",
    "phase": "change",
    "space": {
      "u": 0.92,
      "v": 0.9
    },
    "sentAt": 1785200000000
  }
}
```

有效条件：

- 整个 `event` 按 UTF-8 JSON 计不超过 4 KiB；`eventId` 是 1–100 字符的字符串。
- `targetPetId` 与 `actorPetId` 必须匹配 `[A-Za-z0-9][A-Za-z0-9._-]{0,63}`；`actorOwnerId` 是 1–100 字符的字符串。
- `action` 是 `punch`、`heart`、`grab` 或 `slingshot`。
- `grab` 和 `slingshot` 都要求最长 100 字符的 `grabId`（兼容沿用的手势 ID 字段）以及 `start/change/stop` 阶段；三个阶段都必须携带 `u/v` 均在 `[0, 1]` 的 `space`。`change` 可以在发送前按 `grabId` 合并为最新值；`stop` 不可合并，并以松手事件当刻重新计算的 `space` 作为最终拉动点。
- 入站发送者还必须满足 `actorOwnerId === hello.userId` 且 `actorPetId === hello.petId`。

`sentAt` 当前不参与校验或排序。每个管理器保存最近的互动 ID 以去重；超过 500 个时删除最早项，收缩到约 350 个。

发送端把互动事件发布到全部当前出站服务器连接，不使用仅目标可见的点对点捷径；每台服务器只向其他已完成 `hello` 的连接广播，并按白名单裁剪互动字段（`eventId`、`action`、目标/发起者身份、可选 `sentAt` 与抓取字段），丢弃未知字段，再由 `eventId` 去重。目标所有者收到事件后：

- `heart`：进入正式 `heart` 状态并生成爱心粒子。
- `punch`：根据攻击者相对位置选择 `punched-left/right`，设置击飞速度。
- `grab`：用户直接按住远程宠物时发送 `start`；客户端按每个鼠标事件更新本地最新锚点，但发送前把同一 `grabId` 的 `change` 合并为最新值，网络发送间隔最多每 50 ms 一次。松开时取消尚未发送的 `change`，再用松手当刻重新计算的 `space` 立即发送不可合并的 `stop`。目标所有者仅在默认桌面展示中进入正式 `drag-hold` 状态，按本机显示器活动矩形映射 `u/v`，持续到收到 `stop` 或发起方断开；释放后以 `stop.space` 停在最终位置。
- `slingshot`：用户在弹弓工具下按住远程桌面宠物时发送 `start`，后续阶段与 `grab` 使用同一 50 ms 限频，但发起方和目标所有者都独立执行 5 秒超时。发起方把拉动距离限制为 150 DIP；目标所有者把 `start.space` 映射为弹射起点，把 `stop.space` 映射为释放位置，按两点反向差计算初速度并执行与本机弹弓相同的边界反弹、停止和走回起点流程。发起方只做即时预览，不直接修改远程权威位置。

非目标的房间成员也会消费 `slingshot` 手势用于临时绘制弹弓和皮筋，但不根据手势改写宠物位置或模拟物理；`stop` 后只展示目标所有者发布的权威快照。

这些正式状态再由后续 `pet.snapshot` 向其他节点同步。

## `pet.pose`

场景运行期间不共享场景画面和资源，只发布宠物的两层姿态：

```json
{
  "type": "pet.pose",
  "pose": {
    "protocolVersion": 21,
    "petId": "pet-8d92...",
    "ownerId": "8d92...",
    "seq": 1843,
    "assetHash": "sha256-hex-content-id",
    "sentAt": 1785200000100,
    "sceneId": "ski-adventure",
    "sessionId": "session_xxx",
    "state": "playing",
    "scenePose": "ski-jump-rise",
    "basePose": "jump",
    "transform": {
      "x": 231420.5,
      "y": 638.2,
      "vx": 460,
      "vy": -180,
      "rotation": -0.18,
      "direction": 1,
      "width": 66,
      "height": 68,
      "scaleX": 1,
      "scaleY": 1,
      "opacity": 1
    }
  }
}
```

`transform` 的字段全部必填，且 `pet.pose` 不接受 `space` 或旧 `sceneSpace`，避免同一姿态出现多个位置入口。`x/y` 和 `vx/vy` 的含义由 `sceneId` 唯一对应的场景坐标系统定义；网络层不把它们统一解释为 UV，也不应用 camera。`width/height` 是角色在场景中的逻辑绘制尺寸，`scaleX/scaleY`、`rotation`、`direction` 和 `opacity` 组成公开渲染变换。网络层只接受有限数值、1–512 的尺寸、绝对值不超过 8 的非零缩放和 0–1 的透明度。

`scenePose` 由场景定义；`basePose` 必须是：

```text
idle, walk, run, jump, hit, dizzy, sleep, interact
```

接收端回退顺序：

1. 同场景实现可以解释 `scenePose`。
2. 不支持或未进入场景时使用 `basePose`。
3. 宠物包缺少 `run` 时使用同方向 `walk`；其他缺失动作使用 `idle`。旧包在载入边界已完成一次性名称转换。

`state: "playing"` 表示宠物正在独立场景中游玩，它与场景内部的 `scenePose` 分离。进入相同会话的客户端使用跑酷或滑雪的 `basePose` 与 `transform`；未进入该会话时若本机已有该宠物的桌面快照，可用最后一次桌面快照显示“游玩中”，但这只是接收端缓存行为，不属于 `pet.pose`。雪山、雪坡、树、岩石和雪板不会通过此事件发送；滑雪板由接收端根据当前滑雪场景和公开姿态本地派生绘制。

`pet.pose` 只有一个位置入口：由当前场景的 `SceneCoordinateSystem` 编码的 `transform`。默认桌面场景的常规 `pet.snapshot` 使用显示器活动矩形的归一化 UV；Runner 与滑雪的 `transform` 都直接使用各自 `sceneId` 唯一确定的世界坐标。两者的 camera 都只在本机把世界投影到 Canvas，不进入协议，也不改写角色或障碍物位置。接收端只在相同 `sceneId + sessionId` 中交给对应场景解码；本机之后主动加入相同会话时会立即应用最新缓存姿态。若场景坐标语义发生不兼容变化，随整体网络协议升级，不在姿态中携带独立坐标版本。

接收端保留最近的姿态样本，并以约 100 ms 展示延迟在相邻样本间插值场景坐标、速度、旋转、缩放和透明度；姿态短暂中断时只按场景速度外推最多 100 ms。插值始终在场景自己的坐标系内完成，camera 只参与本机最终绘制，不进入协议。该缓冲使用本机接收时间，不依赖各节点系统时钟同步。

入站监听方验证 `petId/ownerId` 与 `hello` 身份一致，并按 `seq` 拒绝旧姿态；每个姿态仍携带当前 `assetHash`，用于校验动画应该绑定的皮肤。场景公开姿态与普通快照使用同一渲染端远程宠物副本；进入游戏模式后根据位置、姿态和状态变化最快每约 50 ms 发布，无变化时只发送周期关键帧。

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

## `game.event`

```json
{
  "type": "game.event",
  "event": {
    "eventId": "UUID",
    "gameId": "runner",
    "sessionId": "UUID",
    "seq": 18,
    "kind": "input",
    "actorPetId": "pet-actor",
    "actorOwnerId": "owner-actor",
    "sentAt": 1785200000000,
    "payload": {
      "control": "jump",
      "phase": "trigger",
      "clientSeq": 7,
      "targetTick": 842,
      "authorityPetId": "pet-host",
      "authorityEpoch": 3
    }
  }
}
```

允许的 `kind`：

- `session.start`
- `session.join`
- `session.end`
- `input`
- `authority.frame`
- `authority.change`
- `checkpoint`
- `scene.event`

校验要求：

- `gameId` 匹配小写字母开头、最长 40 字符的稳定 ID。
- `sessionId` 是 1–100 字符的字符串。
- `seq` 是大于 0 的整数。
- `eventId` 是 1–100 字符的字符串；整个 `event` 按 UTF-8 JSON 计不超过 72 KiB。
- `actorPetId` 必须匹配 `[A-Za-z0-9][A-Za-z0-9._-]{0,63}`，`actorOwnerId` 是 1–100 字符的字符串；入站连接必须与 `hello` 身份一致。
- `payload` 必须是对象，按 UTF-8 JSON 计不超过 64 KiB。
- `session.start` 必须携带 `seed`、`fixedHz: 120` 和规则对象。中继补充初始 `authorityPetId` 与 `authorityEpoch: 1`。
- 除会话生命周期外的事件都必须携带当前 `authorityPetId + authorityEpoch`。客户端不得提交 `authority.change`。
- `authority.frame`、`checkpoint` 和 `scene.event` 只能由当前主客户端发送，且 `sceneTick` 不得倒退。

每个 `PetRelayServer` 按 `gameId` 保存一个活动会话、参与者集合、当前主客户端 lease、最新 checkpoint 和最多 256 条 checkpoint 后事件。中继不加载 Runner 或滑雪实现，也不执行 120 Hz 游戏物理。服务器先收到的 `session.start` 生效；冲突发送方会收到现有会话及恢复流。仍在桌面场景的客户端只缓存会话，用户主动进入同一种游戏时才发送空 payload 的 `session.join`。

`session.end` 表示发送者退出参与者集合。当前主客户端退出或断线时，中继从仍在线参与者中选择下一位，递增 `authorityEpoch`，清除旧 epoch 的 checkpoint/事件尾部，并广播由中继生成的 `authority.change`。新主客户端必须先提交新 epoch 的 `checkpoint`；在此之前，中继拒绝其 `authority.frame` 和 `scene.event`。退出者的对应 `sceneId + sessionId` 缓存 `pet.pose` 会同时清除；最后一位参与者离开时清除整个会话及其所有场景姿态，避免迟到或重连客户端重放已结束会话的“游玩中”姿态。本地客户端退出场景时也会清除主进程保存的最后 `localPose`，后续重连不会重新发布旧场景姿态。弹弓属于 `default` 桌面状态机，不创建游戏会话。

主客户端约每 50 ms 发布一次 `authority.frame`。`actors` 中每项包含角色状态、当前宠物包动作与场景坐标 transform，以及已经执行的输入序号：

```json
{
  "kind": "authority.frame",
  "payload": {
    "authorityPetId": "pet-host",
    "authorityEpoch": 3,
    "sceneTick": 480,
    "actors": [{
      "petId": "pet-actor",
      "ownerId": "owner-actor",
      "ackClientSeq": 7,
      "state": {
        "version": 4,
        "actorIndex": 1,
        "sceneTick": 480,
        "playerState": "runner-run",
        "player": { "x": 2281, "y": 578, "vx": 560, "vy": 0, "direction": 1, "width": 62, "height": 68, "grounded": true, "ducking": false },
        "hitTimer": 0,
        "invincibleTimer": 0,
        "hitCount": 0,
        "jumpHeld": false,
        "jumpBufferTimer": 0,
        "coyoteTimer": 0.08,
        "landingSquashTimer": 0,
        "moveLeftHeld": false,
        "moveRightHeld": true,
        "cameraOffset": 0,
        "respawnCameraStartX": null
      },
      "pose": {
        "scenePose": "runner-air",
        "basePose": "jump",
        "transform": { "x": 2312, "y": 510, "vx": 560, "vy": -360, "rotation": 0, "direction": 1, "width": 62, "height": 68, "scaleX": 1, "scaleY": 1, "opacity": 1 },
        "collider": { "radiusX": 31, "radiusY": 34, "offsetX": 0, "offsetY": 0 }
      }
    }]
  }
}
```

`checkpoint` 使用相同的 authority 信封与 actors 数组，并额外携带 `checkpointVersion: 1` 和完整 `world`。Runner v18 的 `world.version` 为 3、actor `state.version` 为 4。`world` 携带会话 `seed`、`worldGeneratorVersion: 1`、共享 tick、速度和计分状态，不再携带静态障碍、随机游标或共享相机；每个客户端按 720 DIP 世界 chunk，用 `seed + chunkIndex` 独立重建任意位置的相同障碍。角色状态保存真实世界 `x/y/vx/vy`、朝向和左右按键保持状态；现有 `cameraOffset + respawnCameraStartX` 字段继续用于兼容和受击过渡起点。规则版本 15 的 Camera 正常状态由本机 actor 世界中心和本机 viewport 宽度派生，受击状态则重建同步的刹停与复活轨迹。Runner 的左右输入只把 `vx` 调整为 80、300 或 560 DIP/s，正常游戏路径不会产生负水平速度。Camera 和 viewport 仍不写入 `pet.pose`。主客户端每秒发布 checkpoint；新连接和 `session.join` 按“`session.start` → checkpoint → checkpoint 后事件”恢复。`scene.event` 携带 `sceneTick + eventType + data`，用于命中、死亡、场景破坏等离散事实；未来若障碍可破坏，只同步其确定性 ID 对应的动态覆盖状态。普通客户端不会持续上传位置，只发送带 `clientSeq + targetTick` 的 `input`；主客户端在 120 Hz actor 副本中执行输入并通过 `ackClientSeq` 确认。接收端的公共 multiplayer 层把约 20 Hz `authority.frame` 与 checkpoint 放入快照时间轴，并按权威 tick 间距和实际到包偏差估计抖动，在 80–180 ms 内动态选择展示延迟。时间轴在两个已知状态之间插值所有 actor 的连续数值，离散动作保持到新样本的权威 tick 再切换；它不会为 Runner、滑雪或未来游戏创建展示物理副本，不会计算远程障碍碰撞，也不会越过最后一帧外推。短暂缺帧时保持最后的可靠画面，缓冲恢复后最多以 8% 的额外速率平滑追赶；超过 320 DIP 的传送或重生保持旧姿态直到目标 tick 后直接吸附。本机角色、其他角色和 Camera 都消费同一份插值帧。命中、死亡、抓取与其他离散操作仍只由主客户端批准。该变化只改变接收端表现，不改变任何消息字段或协议版本；桌面远程宠物仍使用原有的姿态插值策略。

Runner actor `state.version: 4` 现在可选携带 `respawnOriginX`，固定记录碰撞瞬间的世界 X；只要存在其他存活玩家，复活点始终取“当前最前方存活玩家后方 140 DIP”，不受死亡点与领先者之间距离影响；候选人必须仍在当前参与者集合中，离队即清除缓存。没有其他存活玩家时取死亡点后方 64 DIP。旧 actor 状态缺少该字段时，接收端回退到封包内的角色 X，因此不改变消息结构或协议版本。

受击恢复中的 actor state 还可选携带 `respawnCameraVelocity`，记录撞击瞬间的 Camera 水平速度。接收端结合已有 `respawnCameraStartX + hitTimer` 重建“平滑减速到零 → smoothstep 移动到复活点”的确定性 Camera 轨迹；旧状态缺少该字段时回退到 actor 当前 `player.vx`，因此仍兼容 `state.version: 4`，不提升外层协议版本。

Runner 的 `playerState` 继续保留在 actor state 中供校验、旧客户端、权威状态恢复和时间轴上的离散动作切换使用。`scenePose/basePose` 随 actor 快照选择动画，接收端宠物包仍独立推进具体图片帧；协议不传动画帧序号或云端播放时间。

对 Runner、滑雪等联网共享场景，`pet.pose` 只作为场景 Presence 和通用动作信号，不是位置 authority。本机加入相同 `sessionId` 后必须等待首个有效 `authority.frame/checkpoint` 才原子显示远端场景 actor，不会先用 owner pose 临时驱动位置。authority actor 接管后，后续 owner `pet.pose` 和同时到达的桌面 `pet.snapshot` 只更新 Presence、桌面隔离缓存与素材，不得覆盖当前场景位置。默认桌面场景仍保持宠物所有者权威。

客户端只把游戏事件发送到当前选定的游戏服务器，不再向所有 P2P 出站连接复制。通过局域网设备连接时，连接目标的中继成为游戏服务器；若双方同时互连，则按稳定的设备 `userId` 选择一方，并主动关闭落选的冗余出站 WebSocket，避免同时停留在两个中继或形成两个场景权威源。没有远端游戏服务器时使用本机回环中继。

当 `kind` 为 `input` 时，运行时要求 `payload` 符合通用场景输入：

- `control`：最长 40 字符的小写稳定控制名。
- `phase`：`trigger`、`start`、`stop` 或 `change`。
- 可选 `value`：连续输入值。
- 可选 `data`：不超过 4 KB 的场景专属对象。
- 可选 `targetPetId`：把输入路由到同一会话中的目标 actor；省略时目标仍是发送者自己。

普通客户端立即把输入交给本机 `handleInput(input, { source: "local" })` 做预测。当前主客户端收到事件后按 `actorPetId` 找到对应权威模拟副本，通过 `queueAuthorityInput(input, targetTick, context)` 排入固定 tick；传输层不解释 `jump` 等具体控制。

世界场景抓取使用 `control: "pet-grab"`：`start/change/stop` 的 `data` 都携带 `grabId + x + y + anchorU + anchorV`。`x/y` 是 camera 反投影后的素材锚点世界坐标，`anchorU/anchorV` 是锚点在逻辑 grid 内的归一化位置；`stop` 中的坐标是最终落点，权威 actor 必须用自身角色尺寸把该锚点还原为物理位置，再结束抓取。权威模拟在发布至少一份包含该精确落点且 `sceneGrab: null` 的 authority frame 或 checkpoint 前不得继续推进该 actor；接收端在确认期间也继续使用同一世界锚点，不得重新投影为 Canvas 坐标。发起方不能仅因收到一个较新的无关帧就结束本地预测；必须先看到相同 `grabId` 被 authority 执行后释放，或确认权威 transform 与最终释放锚点一致。输入同时携带目标 `targetPetId`，由场景运行时在主客户端路由到目标 actor。桌面 `pet.interaction/grab` 的显示器相对 `u/v` 不进入世界场景。

## 内部 IPC 事件

WebSocket 协议之外，Electron 通过 preload 暴露以下内部通道：

| IPC | 方向 | 用途 |
| --- | --- | --- |
| `identity:get-pet-id` | renderer → main | 读取本机稳定 `petId`，用于共享游戏 authority actor 标识 |
| `network:pet-snapshot` | renderer → main | 发布本机快照 |
| `network:pet-pose` | renderer → main | 发布场景控制的本机公开姿态 |
| `network:clear-pet-pose` | renderer → main | 退出场景时清除主进程缓存的本机场景姿态，避免重连时重发旧会话姿态 |
| `network:send-interaction` | renderer → main | 请求发送互动 |
| `network:remote-pet` | main → renderer | 交付远程快照和本机显示器分配 |
| `network:remote-pet-pose` | main → renderer | 交付远程场景姿态及基础姿态 |
| `network:remote-pet-removed` | main → renderer | 删除远程副本 |
| `network:pet-interaction` | main → renderer | 应用互动 |
| `network:send-game-event` | renderer → main | 发送游戏事件信封 |
| `network:game-event` | main → renderer | 交付远程游戏事件 |
| `network:set-lan-discovery-enabled` | management renderer → main | 开启或关闭 UDP 局域网发现；不停止监听、现有连接或宠联网 |
| `network:lan-connect-peer` | management renderer → main | 连接局域网自动发现的设备 |
| `network:lan-connect-url` | management renderer → main | 连接用户输入的局域网 IP、主机名或 WebSocket 地址；裸地址默认端口为 `17654` |
| `network:lan-disconnect-url` | management renderer → main | 断开指定的手动局域网连接 |
| `network:lan-disconnect-peer` | management renderer → main | 退出指定局域网设备 |
| `petnet:connect-url` | management renderer → main | 连接完整宠联网 WebSocket 地址；无密码房间可裸连，带密码房间要求票据，并等待实际握手结果 |
| `petnet:disconnect` | management renderer → main | 退出当前宠联网房间；不影响局域网监听、发现或连接 |
| `petnet:create-room` | management renderer → main | 通过宠联网 HTTP API 创建可选密码房间并连接 |
| `petnet:join-room` | management renderer → main | 使用房间 ID 和可选密码获取连接地址；仅带密码房间签发票据 |
| `petnet:remove-room-password` | management renderer → main | 使用房主凭据删除临时房间密码 |

这些是进程内部实现，不属于跨设备兼容协议。

## 安全限制

局域网监听实现只能用于可信局域网；公网房间入口还需要执行本节所列的同类安全约束：

- 身份可自行声明，没有认证或授权。
- 局域网允许 `ws://` 明文；公网自定义域必须使用 `https://` / `wss://`。
- 局域网没有消息速率限制或互动权限；公网入口仍需按账号、IP、房间和消息类型增加限流与配额。
- 校验没有覆盖所有数值范围和状态枚举。
- 图片虽限制格式和大小，但没有服务端重新编码。
- 入站监听绑定 `0.0.0.0`。

中心房间服务使用独立的 HTTP 控制面和 WebSocket 房间传输；房间密码只传给验证接口并保存为强哈希。当前登录仍以设备自报身份建立 API 边界，正式账号上线后，服务端应根据账号和 `petId` 验证宠物归属，而不是相信客户端提交的完整属性。

## 兼容性规则

修改线上消息格式时：

1. 可选字段优先保持向后兼容。
2. 破坏兼容时升级 `PROTOCOL_VERSION`。
3. 同步更新 `scripts/mock-client.js` 和 `scripts/network-smoke.js`。
4. 为新字段增加明确的运行时校验与上下限。
5. 状态枚举变化同步 `docs/STATE_MACHINE.md`。
6. 运行 `npm run check && npm test && npm run test:network`。
