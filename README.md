# pethop

一个运行在 Windows 10/11 和 macOS 上的 Electron 桌面宠物。它支持拖拽、弹弓发射、屏幕边缘与宠物间碰撞、自定义宠物图片，以及可信局域网内的多宠物互动。

> 当前 `main` 的联网方式是每个客户端同时充当 WebSocket 服务端和客户端，不是中心化房间服务器。房间、密码、加入房间和公网身份认证仍属于后续演进方向。

## 当前能力

- 透明桌面覆盖层，支持多显示器和系统缩放。
- 显式有限状态机驱动待机、爬行、拖拽、瞄准、飞行、碰撞、落地、被锤和爱心反应。
- 弹弓属于独立的 `slingshot` 场景，不会出现在默认桌面场景。
- 本机宠物拥有自己的模拟权；远程宠物按约 50 ms 的快照插值显示。
- 局域网中继与宠物客户端解耦；服务机器上的宠物也作为普通客户端接入，素材按宠物独立缓存且不会进入高频姿态消息。
- 每个网络状态帧携带当前皮肤的 `assetHash`；远端换宠物时会显示提示，素材更新不会回滚移动状态或场景 tick。
- 宠物间使用椭圆近似刚体碰撞；远程宠物的位置不会被本机直接改写。
- 支持 PNG、JPEG、WebP，以及 `.pet.json` / `.zip` 宠物包。
- 内置 WebSocket 协议 v4，可同步宠物素材、状态、方向、速度、显示器局部归一化坐标和服务器权威场景进度。
- 远程互动目前只有 `punch` 和 `heart`。
- 内置确定性跳跃模式和滑雪大冒险；同一服务器上同一种游戏同时只有一个进度，其他玩家不会被强制切换场景，主动进入后会恢复服务器最新 `sceneTick`、地图距离、障碍和随机数状态并立即一起游玩。场景没有房主，创建者退出后仍可继续。
- 游戏场景使用按 `petId` 路由的通用输入事件，统一支持瞬时、按住、释放和连续值输入。
- 默认场景支持自动抓住左右屏幕边缘，并以镜像 Transform 共用一张贴墙姿态。
- 场景通过 `pet.pose` 分享场景姿态和通用基础姿态；进入游戏后桌面坐标保持不变，未进入同一会话的玩家会在宠物原位置看到具体游戏名称，右键可选择“一起玩”，加入后才按场景坐标显示其他宠物的跳跃、翻转或复活。
- 同一 Runner 或滑雪会话使用独立的归一化场景坐标，不复用桌面宠物的透明轮廓 travel rect。
- 跳跃模式开始和复活后有 3 秒无敌时间；撞击会播放受击动画并自动复活，不会阻塞共享场景。
- 桌面安装版支持检查、校验并安装更新。

## 快速开始

需要 Node.js 20+。首次运行：

```sh
npm install
npm start
```

常用检查：

```sh
npm run check
npm test
npm run test:network
```

启动应用后：

- 左键拖动宠物：自由移动。
- 托盘菜单或右键菜单打开“小游戏 → 开始弹弓”，然后向后拖动并松开：发射；落地或按 Esc 后退出并恢复默认场景。
- 右键远程宠物：选择“锤一下”或“送爱心”；对方正在玩联机游戏时，还会显示具体游戏并可选择“一起玩”加入同一进度。
- 托盘菜单“桌宠网络…”或宠物右键菜单“宠联网”：查看局域网自动发现状态和附近的 PetHop 设备；已连接设备可从同一面板退出。
- 为避免误触，宠物右键菜单不提供退出入口；需要退出时请使用托盘菜单。
- 托盘菜单会根据窗口状态显示“隐藏桌宠”或“显示桌宠”；隐藏不会退出应用，再次显示时不会抢占当前窗口焦点。
- 桌面安装版启动检查到新版本后，托盘会显示“更新到 vX.Y.Z…”；即使在首次提示中选择“稍后”，也可随时从托盘下载、校验并安装更新。
- 托盘菜单“小游戏”：可进入弹弓、跳跃模式或滑雪大冒险；游戏中按 Escape 退出。
- 托盘悬浮提示和菜单底部会显示当前应用版本号。
- 本机和远程宠物上方始终显示玩家的显示名称；可从托盘“修改显示名称…”或“桌宠网络…”窗口编辑，名称会持久保存并同步给已连接玩家。

PetHop 自动监听固定的 WebSocket 端口 `17654`，并通过 UDP `17655` 在局域网中发现其他设备。用户不需要设置端口或输入 IP 地址，在“桌宠网络”面板选择发现的设备并点击连接即可；切换设备时会先退出上一台远端服务器，双方同时发起连接时也只保留一个中继连接。联网功能目前只适合可信局域网，不要直接把端口暴露到公网。

## 自定义宠物

默认橙色猫头鹰使用 pethop 宠物包 v3。素材是一张 8×9 atlas：单格 192×208，最多 8 帧，固定一级动画为 `idle / move-right / move-left / move-up / move-down / hit / dizzy / sleep / interact`。

仓库还附带第二个完整角色包“极光雪鸮”：冰蓝羽毛、紫色镜框和金色喙。托盘菜单“切换宠物”会同时列出内置宠物和已导入宠物；选择会自动保存。“导入宠物包…”只把宠物安装到本地宠物库，不改变当前宠物，也不与切换操作混在一起。

从托盘菜单选择“导入宠物包…”，可以加载 `formatVersion: 3` 的 `.pet.json`，也可以直接选择包含 manifest 和 atlas 的 `.zip`：

```json
{
  "formatVersion": 3,
  "id": "my-pet",
  "name": "我的宠物",
  "sprite": {
    "image": "./spritesheet.webp",
    "cellWidth": 192,
    "cellHeight": 208,
    "columns": 8,
    "anchor": { "x": 0.5, "y": 0.9 }
  },
  "animations": {
    "idle": { "row": 0, "frames": [0, 1, 2, 3], "fps": 4, "playback": "loop" },
    "move-right": { "row": 1, "frames": [0, 1, 2, 3, 4, 5, 6, 7], "fps": 10, "playback": "loop" },
    "move-left": { "source": "move-right", "flipX": true }
  }
}
```

`idle` 和 `move-right` 必需；其余动画有稳定回退。飞行、落地、抓墙和弹弓瞄准只选择一级动画并叠加 Transform。v1/v2 清单和裸图片不再加载。完整规范见 [`docs/PET_PACKAGE_V3.md`](docs/PET_PACKAGE_V3.md)。

ZIP 包必须且只能包含一个 `*.pet.json`，atlas 由 manifest 的相对 `sprite.image` 引用。导入 JSON 或 ZIP 时只安装 manifest 和 atlas 到应用本地数据目录，不会提取或执行包内脚本，也不会自动启用新宠物；导入成功后可从“切换宠物”选择。ZIP 最大 5 MB、解压后最大 5 MB、文件数最多 64，atlas 仍须小于 900 KB。安装完成后即使删除原文件，已导入宠物仍可继续使用。

## 当前联网模型

```text
渲染进程 PetStateMachine
        │  每 50 ms 发送本机快照
        ▼
Electron IPC
        ▼
主进程 PetNetworkManager
        ├── WebSocket Server（接受入站连接）
        └── WebSocket Client（连接其他桌宠）
```

连接建立后先发送 `hello`，随后交换 `pet.snapshot`。互动通过 `pet.interaction` 发送，断开后由主机发送 `pet.remove`。宠物所有者负责本机物理和状态机，接收端只映射坐标、插值和渲染。

协议不包含房间、房间密码或玩家提交的完整角色属性。未来引入中心房间服务时，应把开房/加入等领域命令与 WebSocket、HTTP 等传输适配器分离，并由服务端验证密码和宠物归属。

## 项目结构

```text
src/
├── main.js              Electron 生命周期、窗口、托盘、IPC、宠物包
├── renderer.js          宠物状态机、物理、坐标映射和 Canvas 渲染
├── default-scene.js     常驻 default 桌面场景适配器
├── slingshot-scene.js   弹弓场景生命周期和主动退出
├── screen-space.js      相对显示器活动范围与联机坐标映射
├── game-runtime.js      游戏注册、模式切换、会话序号和远端事件入口
├── runner-game.js       固定步进的跳跃跑酷实现
├── ski-adventure-game.js 固定步进的确定性雪坡、滑雪和障碍实现
├── network-manager.js   WebSocket v4 的服务端、客户端、路由和校验
├── server-scene-coordinator.js 服务器权威场景推进和检查点
├── preload.js           桌宠覆盖层的安全 IPC 桥
└── network-*            网络面板及其 IPC 桥
scripts/
├── mock-client.js       协议 v4 模拟客户端
└── network-smoke.js     两个网络管理器的端到端冒烟测试
test/                    Node 测试
docs/                    架构、状态机、协议和发布文档
```

## 文档

- [`docs/STATE_MACHINE.md`](docs/STATE_MACHINE.md)：22 个宠物状态、转换条件和副作用。
- [`docs/NETWORK_PROTOCOL.md`](docs/NETWORK_PROTOCOL.md)：当前实际实现的 WebSocket v4 消息与处理规则。
- [`docs/GAME_FRAMEWORK.md`](docs/GAME_FRAMEWORK.md)：游戏模式分层、Runner 实现及联机扩展契约。
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)：当前对等架构与未来中心房间服务方向。
- [`docs/ROADMAP.md`](docs/ROADMAP.md)：pethop 产品化、公网互动、Steamworks 集成和 Steam 发售路线。
- [`docs/LANDING_DEPLOYMENT.md`](docs/LANDING_DEPLOYMENT.md)：落地页部署说明。
- [`AGENTS.md`](AGENTS.md)：供 AI 编码代理使用的仓库约束和验证清单。

## 构建与发布

```sh
# Windows x64 NSIS
npm run dist:win

# macOS Universal DMG 和 ZIP
npm run dist:mac
```

发布流程以 `package.json` 的版本为准。推送匹配的 `vX.Y.Z` tag 后，GitHub Actions 构建 Windows 和 macOS 安装包并上传。未使用 Apple Developer 证书签名和公证的本地 macOS 构建可能被 Gatekeeper 拦截。

## 已知边界

- 无账号认证、TLS 强制、访问控制、NAT 穿透、房间和反作弊。
- 协议解析是手写的宽松运行时校验，尚无共享 JSON Schema。
- 接收端目前只验证 `state` 是字符串，没有验证它属于状态机枚举。
- `sling-moving` 已定义并可渲染，但当前代码没有进入该状态的生产转换。
- 自动测试覆盖网络冒烟和更新逻辑；状态机/物理主要依赖启动时自测。
