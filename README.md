# pethop

一个运行在 Windows 10/11 和 macOS 上的 Electron 桌面宠物。它支持拖拽、弹弓发射、屏幕边缘与宠物间碰撞、自定义宠物图片，以及可信局域网内的多宠物互动。

> Electron `main` 的默认联网方式仍是每个客户端同时充当 WebSocket 服务端和客户端。仓库另含可独立部署的临时内存房间服务器 MVP；它没有账号、持久房间、断线恢复或完整公网身份认证。

## 当前能力

- 透明桌面覆盖层，支持多显示器和系统缩放。
- 显式有限状态机驱动待机、爬行、拖拽、瞄准、飞行、碰撞、落地、被锤和爱心反应。
- 弹弓是默认桌面场景中的显式功能，采用固定重力与全边界反弹的标准弹道。
- 本机宠物拥有自己的模拟权；运动状态按 50–100 ms 自适应发布，状态切换立即发布，静止时只保留周期关键帧。
- 局域网中继与宠物客户端解耦；服务机器上的宠物也作为普通客户端接入。局域网首次握手可内联 v4 ZIP bundle 或兼容 v3 atlas，宠联网会先按 SHA-256 上传到 R2，WebSocket 只传对象引用，接收端校验哈希后写入本地缓存。
- 每个网络状态帧携带当前皮肤的 `assetHash`；远端换宠物时会显示提示，素材更新不会回滚移动状态或场景 tick。
- 宠物间使用椭圆近似刚体碰撞；远程宠物的位置不会被本机直接改写。
- 支持 PNG、JPEG、WebP，以及 `.pet.json` / `.zip` 宠物包。
- 内置 WebSocket 协议 v8，可同步宠物素材引用、状态、方向、速度、显示器局部归一化坐标和客户端场景进度；中继把 50 ms 窗口内的高频状态合并为公共 `room.frame`，并负责状态缓存、背压和压缩。
- 远程互动目前只有 `punch` 和 `heart`。
- 内置确定性跳跃模式和滑雪大冒险；跳跃模式包含下蹲、空中障碍和更强碰撞/落地反馈，滑雪大冒险使用程序化世界坐标地形与角色跟随相机，并包含自动滑行、A/D 前后翻、跳台地形、洞穴/桥梁/屋顶场景段、输入缓冲、宽容落地和贴坡障碍。同一服务器上同一种游戏同时只有一个进度，其他玩家不会被强制切换场景，主动进入后会恢复创建者客户端发布的最新 `sceneTick`、地图距离、障碍和随机数状态并立即一起游玩。小游戏规则与动作只存在于客户端，扩展游戏不要求更新服务器。
- 游戏场景使用按 `petId` 路由的通用输入事件，统一支持瞬时、按住、释放和连续值输入。
- 默认场景支持自动抓住左右屏幕边缘，并以镜像 Transform 共用一张贴墙姿态。
- 场景通过 `pet.pose` 分享场景姿态和通用基础姿态；进入游戏后桌面坐标保持不变，未进入同一会话的玩家会在宠物原位置看到具体游戏名称，右键可选择“一起玩”，加入后才按场景坐标显示其他宠物的跳跃、翻转或复活。
- 同一 Runner 或滑雪会话使用独立的归一化场景坐标，不复用桌面宠物的透明轮廓 travel rect。
- 跳跃模式开始和复活后有 3 秒无敌时间；撞击会播放受击动画并自动复活，不会阻塞共享场景。
- 桌面安装版启动约 5 秒后检查新版本，并在持续运行期间每 30 分钟复查一次；发现更新时在本机宠物名称上方显示可点击提示。点击后打开管理中心，由用户确认开始下载；安装包通过 SHA-256 校验后会自动启动安装并退出当前应用。

## 房间邀请链接

安装版会注册 `pethop://` 深链协议。进入房间后可点击“复制邀请链接”生成 `https://pet-hop.online/join/room_xxx`；接收方打开官网邀请页后会尝试唤醒已有的 pethop 实例（或启动应用），再打开宠联网页面并预填加入房间对话框。未安装时邀请页会保留 Windows 和 macOS 下载入口。应用不会自动加入，用户仍需确认；密码房的密码必须在本机输入，不得放进分享链接。

深链只接受单个合法 `roomId`，不会接受密码、连接票据、控制面地址或任意 WebSocket 地址。开发模式可用 `npx electron . "pethop://join?roomId=room_xxx"` 模拟冷启动；macOS 需要使用打包后的应用验证系统协议关联。

## 快速开始

需要 Node.js 20+。首次运行：

```sh
npm install
npm start
```

开发管理界面时使用：

```sh
npm run dev
```

该命令启动 Vite 和 Electron，并默认连接线上宠联网控制面 `https://api.pet-hop.online`。桌面端只连接控制面；创建或加入房间时，控制面会选择健康房间节点并返回其绝对 WebSocket 地址。`npm run dev` 不再启动本地主服或本地房间服；需要开发服务端时，分别使用下方的 `npm run server` 和 `npm run room-server`。`ui/` 修改由 Vite 热更新，`src/`、`package.json` 或内置宠物资源修改后 Electron 会自动重启。

常用检查：

```sh
npm run check
npm test
npm run test:network
```

仓库还包含可独立运行的宠联网控制面与临时房间节点 MVP：

```sh
PETHOP_ROOM_SECRET="replace-with-at-least-32-bytes" npm run room-server
PETHOP_CONTROL_SECRET="replace-with-at-least-32-bytes" npm run server
```

控制面默认监听 `0.0.0.0:17000`，房间节点默认监听 `0.0.0.0:17001`。桌面端先登录控制面并上传当前宠物素材对象到 R2；创建房间时，控制面从上报健康状态的节点中选择荷载最低者，并返回该节点的绝对 WebSocket 地址，客户端不经控制面代理实时消息。每个临时房间最多容纳 16 个已完成握手的唯一宠物成员；房间最后一名成员退出 3 分钟后自动注销。管理界面不提供主服务器设置；正式版固定使用 `https://api.pet-hop.online`。开发环境可设置 `PETHOP_PETNET_CONTROL_SERVER_URL`，通过 `npm run dev` 启动时也可使用 `PETHOP_DEV_PETNET_CONTROL_URL=http://127.0.0.1:17000`。R2 运行变量和安全边界见 [`docs/EPHEMERAL_ROOM_SERVER.md`](docs/EPHEMERAL_ROOM_SERVER.md)。

启动应用后：

- 左键拖动宠物：自由移动。
- 鼠标悬停在本机宠物上时会显示原创手背抓手光标；按住拖动或拉弹弓时切换为握紧状态，素材加载失败时回退到系统 `grab` / `grabbing` 光标。
- 右键本机宠物并直接选择“弹弓”，然后向后拖动并松开：发射；宠物会在屏幕边界反弹，速度衰减到停止阈值后归零并瞬移回弹射起点，再恢复桌面行为；瞄准时可按 Esc 取消。
- 右键本机宠物选择“设置”：直接打开管理中心的设置页。“避开系统栏”默认开启，也可按需关闭。
- 右键远程宠物：选择“锤一下”或“送爱心”；对方正在玩联机游戏时，还会显示具体游戏并可选择“一起玩”加入同一进度。
- 托盘或宠物右键菜单“宠联网”会打开宠联网临时房间页；主服务器创建/加入位于该页，完整房间 WebSocket 地址直连入口只在开发模式显示。“局域网连接”顶级页签只负责自动发现和连接附近设备。
- 本机宠物右键菜单上方功能组提供“宠物包管理”，并直接打开管理中心的“宠物包”页面；右键菜单不再重复提供“导入宠物包”，导入操作统一在该页面完成。托盘“设置”会打开统一管理中心的设置页。管理中心采用 Svelte/Vite 单页应用，并通过 `#/petnet`、`#/lan`、`#/pet`、`#/pets`、`#/pets/:key`、`#/settings` 路由管理宠联网、局域网连接、宠物身份、宠物包详情和设置；未来管理能力可继续按页面扩展。
- “宠物属性”页面可编辑显示名称；联机使用的宠物 ID 由应用内部生成并管理。
- “宠物包”页面可以导入、启用和删除已安装的宠物包。内置宠物不可删除；删除当前正在使用的已安装宠物时会自动切回默认宠物。宠物卡片悬停时会播放默认动画；开发模式的详情页可以切换显示各帧与 Canvas 引擎一致的 ellipse/polygon，生产构建不显示碰撞体调试控件。
- “局域网连接”标题下方会显示本机可用于连接的局域网 IPv4 地址；存在多个有效网卡时会全部列出，并排除 `198.18.0.0/15` 基准测试/虚拟隧道保留网段。
- 管理中心把“宠联网”和“局域网连接”作为两个独立的顶级页签；“局域网连接”页内的自动发现开关默认开启，只控制 UDP 局域网发现。关闭后不会停止本机监听、断开现有连接或影响宠联网。选择会在下次启动时保留，旧版总网络开关设置会自动迁移。
- 宠联网页点击“加入房间”后，会在 Dialog 中填写房间 ID 和可选密码；加入成功后 Dialog 自动关闭。
- 宠联网页点击“创建房间”后，会在 Dialog 中填写可选密码；创建成功后 Dialog 自动关闭。
- 宠联网房间连接成功后，页面会隐藏创建和加入入口并显示“退出房间”；开发模式下的直连入口也会一并隐藏，退出后恢复这些入口，局域网连接不受影响。
- 管理中心的成功和错误反馈使用应用级 toast，在页面切换时仍由顶层统一展示；toast 使用深色背景与亮色文字，不显示图标。
- 宠联网连接使用双向 WebSocket 心跳检测半断开连接；无密码房间使用裸 WebSocket 地址直接重连，带密码房间重新签发短期票据，主动点击“退出房间”会停止重连。
- 宠联网页会记住并显示最近一次成功连接的房间 ID；从创建或加入流程连接时，也会把密码写入 Electron `userData` 下的最近房间配置，以便一键再次加入。连接票据和房主凭据不会保存，该配置写入不属于开发重启监听范围。
- 联机时会在加入房间和切换宠物时同步当前宠物 bundle 引用与动画描述；其他设备按稳定的宠物实例 ID 分别显示素材，切换进度会显示在对应玩家上方，位置快照不会重复传输图片。
- “锤一下”会让目标宠物水平击退，不附加重力坠落；短暂受击后目标会使用走路动画返回受击位置。
- 局域网页只连接自动发现的设备，不接受手动服务器地址；宠联网页接受无密码房间的裸 `ws://` / `wss://` 地址，带密码房间地址必须包含短期票据。
- 宠联网或局域网联机期间，本机与远程宠物的右键菜单都会显示“退出房间”；点击后断开当前房间连接，但保留局域网监听和自动发现服务。
- 桌面端只允许一个 Electron 应用实例；重复启动会唤醒已有桌宠，若管理窗口已经打开则将其显示并聚焦。
- 本机宠物右键菜单可直接选择“隐藏桌宠”；托盘菜单会根据窗口状态显示“隐藏桌宠”或“显示桌宠”。隐藏不会退出应用，再次显示时不会抢占当前窗口焦点。
- 桌面安装版启动或每 30 分钟复查到新版本后，托盘会显示“更新到 vX.Y.Z…”，管理中心侧边栏底部右侧也会显示更新按钮；即使在首次提示中选择“稍后”，也可随时从这两个入口下载、校验并安装更新。
- 托盘菜单和宠物右键菜单中的“小游戏”只包含跳跃模式与滑雪大冒险；跳跃模式中按空格/向上键跳跃，提前松开会形成短跳，按住向下键或 S 下蹲；滑雪大冒险进入后立即滑行，空格/向上键只跳跃，A/左方向键后翻，D/右方向键前翻；游戏中按 Escape 退出。弹弓只作为本机宠物右键菜单的独立入口。
- 托盘悬浮提示和菜单底部会显示当前应用版本号。
- 本机和远程宠物上方始终显示玩家的显示名称；可从管理中心“宠物属性”页面编辑，名称会持久保存并同步给已连接玩家。

网络服务开启时，PetHop 自动监听固定的 WebSocket 端口 `17654`，并通过 UDP `17655` 在局域网中发现其他设备。用户在“局域网连接”页选择自动发现的设备；双方同时发起连接时也只保留一个中继连接。开发模式下，“宠联网”页可接收公网房间完整 WebSocket 地址。`ws://` 不提供传输加密，联网功能目前只适合测试或可信网络；正式公网服务器应使用经过认证的 `wss://` 服务。

## 自定义宠物

默认角色“橘团”使用目录式 pethop 宠物包 v4。每个状态直接列出独立图片帧，不再从 8×9 atlas 裁剪；固定一级状态为 `idle / move-right / move-left / move-up / move-down / hit / dizzy / sleep / interact`。每一帧都同时声明图片和与 Canvas 引擎对齐的 ellipse 或凸 polygon，状态只描述动画播放和允许的转换。

内置角色还包括“卡皮巴拉”、“烟花兔”和快递企鹅“闪送”。这些角色分别使用暖棕动物、节庆星火和活力快递主题，拥有完整且相互独立的九组一级动画。应用启动时会自动扫描 `assets/pets/*/*.pet.json`；新增或移除一个完整宠物目录即可同步更新内置宠物，无需修改代码。托盘菜单“切换宠物”会同时列出内置宠物和已导入宠物；选择会自动保存。导入操作只把宠物安装到本地宠物库，不改变当前宠物，也不与切换操作混在一起。

从管理中心的“宠物包”页面选择“导入宠物包”，可以加载 `formatVersion: 4` 的 `.pet.json`，也可以直接选择包含 manifest 和全部图片帧的 `.zip`；旧 atlas v3 包仍可导入，并自动获得宽松的默认状态图：

```json
{
  "formatVersion": 4,
  "id": "my-pet",
  "name": "我的宠物",
  "states": {
    "idle": {
      "animation": {
        "frames": [{
          "image": "./states/idle/000.webp",
          "collider": { "type": "ellipse", "radiusX": 0.34, "radiusY": 0.41, "offsetX": 0, "offsetY": 0.04 }
        }],
        "fps": 4,
        "playback": "loop"
      },
      "transitions": "*"
    },
    "move-right": {
      "animation": {
        "frames": [{
          "image": "./states/move-right/000.webp",
          "collider": { "type": "polygon", "points": [{ "x": -0.3, "y": -0.4 }, { "x": 0.3, "y": -0.4 }, { "x": 0.35, "y": 0.4 }, { "x": -0.35, "y": 0.4 }] }
        }],
        "fps": 10,
        "playback": "loop"
      },
      "transitions": ["idle"]
    }
  }
}
```

`idle` 和 `move-right` 状态必需；每个动画可包含 1–64 张 PNG、JPEG 或 WebP 静态帧，每帧必须提供 `{ image, collider }`。碰撞体数值相对于宠物绘制宽高归一化，运行时按当前帧转换为引擎 DIP ellipse 或凸 polygon。`transitions: "*"` 可用于允许当前包内全部状态。飞行、落地、抓墙和弹弓瞄准仍由运行时语义状态控制，再映射到包内状态。v1/v2、旧的状态级 v4 collider 草案和裸图片不再加载。完整规范与可复制示例见 [`docs/PET_PACKAGE_V4.md`](docs/PET_PACKAGE_V4.md) 和 [`examples/orange-owl/orange-owl.pet.json`](examples/orange-owl/orange-owl.pet.json)。

ZIP 包必须且只能包含一个 `*.pet.json`，图片由各状态的 `animation.frames[*].image` 相对引用。导入 JSON 或 ZIP 时只安装 manifest 和被引用的图片，不会执行包内脚本，也不会自动启用新宠物；导入成功后可从“切换宠物”选择。ZIP 最大 10 MiB、解压后最大 10 MiB、文件数最多 256、单帧最大 2 MiB。安装完成后即使删除原文件，已导入宠物仍可继续使用。

## 当前联网模型

```text
渲染进程 PetStateMachine
        │  按状态与运动变化发送本机快照
        ▼
Electron IPC
        ▼
主进程 PetNetworkManager
        ├── WebSocket Server（接受入站连接）
        └── WebSocket Client（连接其他桌宠）
```

连接建立后先发送 `hello`；宠联网的 `hello.asset` 和首次 `pet.snapshot.asset` 只携带 R2 `assetId`、SHA-256、MIME 与动画 profile，局域网则保留内联 Data URL。后续高频快照与姿态由中继合并为 `room.frame`。互动通过 `pet.interaction` 立即发送，断开后由主机发送 `pet.remove`。宠物所有者负责本机物理和状态机，接收端忽略批次中自己的回显，只映射其他宠物的坐标、插值和渲染。

协议不包含房间、房间密码或玩家提交的完整角色属性。未来引入中心房间服务时，应把开房/加入等领域命令与 WebSocket、HTTP 等传输适配器分离，并由服务端验证密码和宠物归属。

## 项目结构

```text
src/
├── main.js              Electron 生命周期、窗口、托盘、IPC、宠物包
├── renderer.js          宠物状态机、输入和桌面领域适配
├── engine/              帧循环、camera、sprite、物理和游戏运行时
│   ├── render.js        场景合成与跨模式 overlay
│   ├── canvas.js        局部、世界、Canvas 坐标和 camera
│   ├── sprite.js        独立帧/v3 atlas 动画、sprite collider 和开发调试层
│   ├── physics.js       固定步长积分与碰撞求解
│   └── game-runtime.js  游戏注册、模式切换、会话和远端事件入口
├── default-scene.js     常驻 default 桌面场景适配器
├── screen-space.js      相对显示器活动范围与联机坐标映射
├── game-physics.js      小游戏的 Planck 物理适配层
├── runner-game.js       固定步进的跳跃跑酷实现
├── ski-adventure-game.js 固定步进的确定性雪坡、滑雪和障碍实现
├── network-manager.js   WebSocket v8 的通用中继、客户端、路由和校验
├── preload.js           桌宠覆盖层的安全 IPC 桥
└── management-preload.js 管理中心的安全 IPC 桥
ui/
├── src/App.svelte       管理中心应用壳与侧边导航
└── src/routes/          网络、宠物属性、宠物包、详情和设置页面
scripts/
├── dev.mjs              Vite 与 Electron 联合开发入口
├── mock-client.js       协议 v8 模拟客户端
└── network-smoke.js     两个网络管理器的端到端冒烟测试
test/                    Node 测试
docs/                    架构、状态机、协议和发布文档
```

## 文档

- [`docs/STATE_MACHINE.md`](docs/STATE_MACHINE.md)：22 个宠物状态、转换条件和副作用。
- [`docs/NETWORK_PROTOCOL.md`](docs/NETWORK_PROTOCOL.md)：当前实际实现的 WebSocket v8 消息与处理规则。
- [`docs/GAME_FRAMEWORK.md`](docs/GAME_FRAMEWORK.md)：游戏模式分层、Runner 实现及联机扩展契约。
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)：当前对等架构与未来中心房间服务方向。
- [`docs/ROADMAP.md`](docs/ROADMAP.md)：pethop 产品化、公网互动、Steamworks 集成和 Steam 发售路线。
- [`docs/TODO.md`](docs/TODO.md)：尚未实现的产品与技术事项。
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

- 默认 Electron LAN 模式无账号认证、TLS 强制、访问控制、NAT 穿透和反作弊；临时房间服务器只有能力令牌隔离，不提供可信账号身份或房间持久化，也不会承担权威模拟。未来反作弊与可信结果由独立中间件提供。
- 协议解析是手写的宽松运行时校验，尚无共享 JSON Schema。
- 接收端目前只验证 `state` 是字符串，没有验证它属于状态机枚举。
- `sling-moving` 已定义并可渲染，但当前代码没有进入该状态的生产转换。
- 自动测试覆盖网络冒烟和更新逻辑；状态机/物理主要依赖启动时自测。
