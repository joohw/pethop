# pethop

[![CI](https://github.com/joohw/pethop/actions/workflows/ci.yml/badge.svg)](https://github.com/joohw/pethop/actions/workflows/ci.yml)
[![License: AGPL-3.0-only](https://img.shields.io/badge/license-AGPL--3.0--only-blue.svg)](LICENSE)

[设计说明](DESIGN.md) · [贡献指南](CONTRIBUTING.md) · [文档索引](docs/README.md) · [更新日志](CHANGELOG.md)

一个运行在 Windows 10/11 和 macOS 上的 Electron 桌面宠物。它支持拖拽、弹弓发射、屏幕边缘与宠物间碰撞、自定义宠物图片，以及可信局域网内的多宠物互动。

> Electron `main` 的局域网模式仍是每个客户端同时充当 WebSocket 服务端和客户端。公网宠联网完全运行在 Cloudflare：独立 Worker 提供 API，每房间一个 Durable Object 提供 WebSocket 协调，R2 保存素材；Node.js 临时房间服务只保留为本地开发和协议互操作实现。生产域名固定为 `api.pet-hop.online`，当前登录仍不是正式账号认证。

## 当前能力

- 透明桌面覆盖层，支持多显示器和系统缩放。
- 显式有限状态机驱动待机、爬行、拖拽、瞄准、飞行、碰撞、落地、被锤和爱心反应。
- 弹弓是默认桌面场景中的显式功能，采用固定重力与全边界反弹的标准弹道；飞行中按水平速度使用左右移动状态，侧边反弹后立即换向。
- 本机宠物拥有自己的模拟权；运动状态按 50–100 ms 自适应发布，状态切换立即发布，静止时只保留周期关键帧。
- 局域网中继与宠物客户端解耦；服务机器上的宠物也作为普通客户端接入。局域网首次握手可内联 v4 ZIP bundle 或兼容 v3 atlas，宠联网会先按 SHA-256 上传到 R2，WebSocket 只传对象引用，接收端校验哈希后写入本地缓存。
- 每个网络状态帧携带当前皮肤的 `assetHash`；远端换宠物时会显示提示，素材更新不会回滚移动状态或场景 tick。
- 宠物间使用椭圆近似刚体碰撞；远程宠物的位置不会被本机直接改写。
- 支持 PNG、JPEG、WebP 帧素材；可安装的宠物包统一使用 `.pethop`。
- 内置 WebSocket 协议 v21，可同步 v3/v4/v5 宠物素材引用、桌面状态、场景 Transform，以及共享游戏的输入、权威 actor 帧、checkpoint 和场景事件；中继负责主客户端 epoch、恢复缓存、背压与压缩，不运行游戏规则。
- 桌面互动支持抓取、捶打、爱心和弹弓；默认桌面悬停宠物时可用滚轮切换。抓取按住拖动且不限制持续时间，捶打和爱心左键触发，弹弓可抓住本机或远程桌面宠物并以左键向后拖动瞄准。受击和弹弓流程中会锁定其他互动，受击结束、弹弓完成或取消后自动恢复抓取。远程弹弓瞄准最多持续 5 秒。默认桌面由目标玩家自己的客户端按相对 UV 权威落位、计算弹射并模拟物理；共享世界场景先把鼠标经 camera 反投影为世界锚点，再由房主 authority 写入目标 actor。
- 内置确定性跳跃模式和滑雪大冒险；同一服务器上同一种游戏同时只有一个进度，其他玩家不会被强制切换场景。首位参与者成为主客户端，以 120 Hz 权威模拟所有角色；引擎级 multiplayer 层把约 20 Hz 权威帧放入 80–180 ms 自适应延迟时间轴，根据真实快照间隔和到包抖动调整缓冲，在两个已知状态之间插值人物、动作和 Camera，不让每个游戏各自实现网络预测。主客户端退出后房间中继递增 epoch、迁移权威并要求新 checkpoint，不存在创建者状态回退协议。
- 游戏场景使用按 `petId` 路由的通用输入事件，统一支持瞬时、按住、释放和连续值输入。
- 默认场景支持自动抓住左右屏幕边缘，并以镜像 Transform 共用一张贴墙姿态。
- 场景通过 `pet.pose` 分享当前场景、场景姿态、通用基础姿态和该场景唯一的 Transform；未进入同一会话的玩家可依据本机缓存的最后桌面快照看到具体游戏名称，右键选择“一起玩”后才按场景坐标显示其他宠物的跳跃、翻转或复活。
- 每个场景拥有独立坐标系统：默认桌面场景使用显示器活动矩形的归一化 UV，Runner 和滑雪都使用世界坐标并由本机 camera 投影；它们不复用桌面宠物的透明轮廓 travel rect。
- 共享游戏中，同一会话的其他玩家只有从当前 camera 的左侧或右侧完全离开可视范围后，才会在对应屏幕边缘内缩 48 DIP 的安全区显示圆形角色头像和世界坐标距离；单纯上下越界不显示，多个玩家位于同一方向时会自动错开。
- Runner 中所有玩家的跑步、跳跃上升、下落、落地、下蹲和受击动作都随同一条权威时间轴切换；图片帧仍由接收端宠物包的本地动画时钟独立播放，网络不逐帧传动画图片或播放时间。
- 跳跃模式开始和复活后有 3 秒无敌时间；撞击会播放受击动画，Camera 先沿撞击瞬间的水平速度平滑减速到停止，再从静止状态平滑移动到复活点并重新居中，不会阻塞共享场景。
- 桌面安装版启动约 5 秒后检查新版本，并在持续运行期间每 30 分钟复查一次；发现更新时在本机宠物名称上方显示可点击提示。点击后打开管理中心，由用户确认开始下载；确认弹窗会立即关闭，下载百分比、SHA-256 校验和启动安装阶段会同步显示在管理中心侧边栏与宠物上方，更新期间不会继续显示可点击的“发现新版本”提示。安装包校验成功后会自动退出当前应用、静默安装并重新启动新版 pethop。

## 房间邀请链接

安装版会注册 `pethop://` 深链协议。进入房间后可点击“复制邀请链接”生成 `https://pet-hop.online/join/room_xxx`；接收方打开官网邀请页后会尝试唤醒已有的 pethop 实例（或启动应用），再打开宠联网页面并预填加入房间对话框。未安装时邀请页会保留 Windows 和 macOS 下载入口。应用不会自动加入，用户仍需确认；密码房的密码必须在本机输入，不得放进分享链接。

深链只接受单个合法 `roomId`，不会接受密码、连接票据、控制面地址或任意 WebSocket 地址。开发模式可用 `npx electron . "pethop://join?roomId=room_xxx"` 模拟冷启动；macOS 需要使用打包后的应用验证系统协议关联。

## 快速开始

需要 Node.js 22 和 npm。首次克隆后：

```sh
npm ci
npm start
```

开发管理界面时使用：

```sh
npm run dev
```

该命令启动 Vite 和 Electron，并默认连接线上宠联网控制面 `https://api.pet-hop.online`。该域名由 Cloudflare Worker 按 `roomId` 路由到对应 Durable Object，并返回兼容的绝对 WebSocket 地址；桌面端不感知服务端拓扑。`npm run dev` 不会启动云端或本地房间服务；需要测试 Node.js 兼容服务时，分别使用下方的 `npm run server` 和 `npm run room-server`。`ui/` 修改由 Vite 热更新，`src/`、`package.json` 或内置宠物资源修改后 Electron 会自动重启。

需要第二个真实客户端测试桌面交互时，可运行 `npm run mock:desktop`。该命令使用独立的临时 `userData` 和宠物身份，在不可见的 Electron `BrowserWindow` 中运行与正式桌宠相同的 preload、renderer、状态机、Canvas 物理和网络发布逻辑，并自动连接 `ws://127.0.0.1:17654`；主客户端会把它显示为远程宠物。可用 `npm run mock:desktop -- --id=beta --connect=ws://127.0.0.1:17654` 启动具名实例。它不创建托盘、管理中心、本地中继或自动发现，也不检查更新；结束命令即可关闭实例。

常用检查（与 CI 保持一致）：

```sh
npm run check
npm test
npm run build:ui
npm run test:network
```

Cloudflare 后端改动还需要运行 `npm run test:cloudflare`；首次运行前先安装后端依赖：

```sh
npm ci --prefix server/cloudflare
```

仓库还保留可独立运行的 Node.js 宠联网控制面与临时房间节点，仅用于本地联调和互操作测试：

```sh
PETHOP_ROOM_SECRET="replace-with-at-least-32-bytes" npm run room-server
PETHOP_CONTROL_SECRET="replace-with-at-least-32-bytes" npm run server
```

Node.js 控制面默认监听 `0.0.0.0:17000`，房间节点默认监听 `0.0.0.0:17001`，并继续支持节点调度与内存房间，但没有生产部署入口。Cloudflare Worker 的本地开发、Workers Builds 自动部署、R2/DO bindings、自定义域和 Cloudflare deployment 回滚方式见 [`docs/EPHEMERAL_ROOM_SERVER.md`](docs/EPHEMERAL_ROOM_SERVER.md)。管理界面不提供主服务器设置；正式版固定使用 `https://api.pet-hop.online`。开发环境可设置 `PETHOP_PETNET_CONTROL_SERVER_URL`，通过 `npm run dev` 启动时也可使用 `PETHOP_DEV_PETNET_CONTROL_URL=http://127.0.0.1:17000`。

启动应用后：

- 左键拖动宠物：自由移动。
- 默认桌面悬停本机或远程宠物时，滚轮可在“抓取 / 捶打 / 爱心 / 弹弓”间切换，各模式显示对应指针。受击和弹弓进行中不能切换或触发其他互动，完成后自动恢复抓取。素材加载失败时回退到系统光标。远程拖拽持续到松开，远程弹弓瞄准最长持续 5 秒；世界场景仍直接使用抓取和世界锚点，不复用桌面 UV。
- 滚轮切换到“弹弓”后，在本机或远程桌面宠物上向后拖动并松开：发射；房间内其他玩家会同步看到固定弹弓和拉伸中的皮筋，松手后改为显示目标所有者发布的权威飞行。目标宠物由自己的客户端模拟屏幕边界反弹，速度衰减到停止阈值后归零并走回弹射起点，再恢复抓取；瞄准本机宠物时可按 Esc 取消。
- 右键本机宠物选择“设置”：直接打开管理中心的设置页。“避开系统栏”默认开启，也可按需关闭。
- 右键远程宠物：选择“锤一下”或“送爱心”；对方正在玩联机游戏时，还会显示具体游戏并可选择“一起玩”加入同一进度。
- 托盘或宠物右键菜单“宠联网”会打开宠联网临时房间页；主服务器创建/加入位于该页，完整房间 WebSocket 地址直连入口只在开发模式显示。“局域网连接”顶级页签支持自动发现附近设备，也可输入局域网 IP、主机名或 WebSocket 地址手动连接。
- 本机宠物右键菜单上方功能组提供“宠物包管理”，并直接打开管理中心的“宠物包”页面；右键菜单不再重复提供“导入宠物包”，导入操作统一在该页面完成。托盘“设置”会打开统一管理中心的设置页。管理中心采用 Svelte/Vite 单页应用，并通过 `#/petnet`、`#/lan`、`#/pet`、`#/pets`、`#/pets/:key`、`#/settings` 路由管理宠联网、局域网连接、宠物身份、宠物包详情和设置；未来管理能力可继续按页面扩展。
- “宠物属性”页面可编辑显示名称；联机使用的宠物 ID 由应用内部生成并管理。
- “宠物包”页面可以导入、启用和删除已安装的宠物包。内置宠物不可删除；删除当前正在使用的已安装宠物时会自动切回默认宠物。宠物卡片悬停时会播放默认动画；详情页按宠物包实际提供的动作动态展示预览和动作名称。开发模式还可以切换显示各帧与 Canvas 引擎一致的 ellipse/polygon，生产构建不显示碰撞体调试控件。
- 鼠标悬停在桌面宠物上时，宠物会使用包内 `interact` 动画显示“开心”姿势；该反馈只覆盖当前显示，不会打断行走、飞行或其他物理状态。
- “局域网连接”标题下方会显示本机可用于连接的局域网 IPv4 地址；存在多个有效网卡时会全部列出，并排除 `198.18.0.0/15` 基准测试/虚拟隧道保留网段。
- 管理中心把“宠联网”和“局域网连接”作为两个独立的顶级页签；“局域网连接”页内的自动发现开关默认开启，只控制 UDP 局域网发现。关闭后不会停止本机监听、断开现有连接或影响宠联网。选择会在下次启动时保留，旧版总网络开关设置会自动迁移。
- 宠联网页点击“加入房间”后，会在 Dialog 中填写房间 ID 和可选密码；加入成功后 Dialog 自动关闭。
- 宠联网页点击“创建房间”后，会在 Dialog 中填写可选密码；创建成功后 Dialog 自动关闭。
- 宠联网房间连接成功后，页面会隐藏创建和加入入口并显示“退出房间”；开发模式下的直连入口也会一并隐藏，退出后恢复这些入口，局域网连接不受影响。
- 管理中心的成功和错误反馈使用应用级 toast，在页面切换时仍由顶层统一展示；toast 使用深色背景与亮色文字，不显示图标。
- 宠联网和局域网出站连接共用双向 WebSocket 心跳与退避重连逻辑。自动发现连接会在重连时采用目标设备最近一次广播的地址，手动局域网连接与无密码宠联网房间复用原地址，带密码房间重新签发短期票据；主动点击“退出房间”或断开设备会停止对应重连。
- 宠联网页会记住并显示最近一次成功连接的房间 ID；从创建或加入流程连接时，也会把密码写入 Electron `userData` 下的最近房间配置，以便一键再次加入。连接票据和房主凭据不会保存，该配置写入不属于开发重启监听范围。
- 联机时会在加入房间和切换宠物时同步当前宠物 bundle 引用与动画描述；其他设备按稳定的宠物实例 ID 分别显示素材，切换进度会显示在对应玩家上方，位置快照不会重复传输图片。
- “锤一下”会让目标宠物水平击退，不附加重力坠落；短暂受击后目标会使用走路动画返回受击位置。
- 局域网页既可连接自动发现的设备，也接受 `192.168.43.135`、`主机名:端口` 或完整 `ws://` / `wss://` 地址；裸 IP 和主机名默认使用端口 `17654`。宠联网页的开发直连入口也会识别这类裸局域网地址并自动切换到局域网连接；包含 `/v1/rooms/` 的地址仍按宠联网房间处理，带密码房间必须包含短期票据。
- 自动发现会按 `PROTOCOL_VERSION` 标记通信协议不兼容的设备并禁止连接；手动连接遇到协议不兼容时会停止重连，并提示将两端 PetHop 更新到支持相同通信协议的版本。应用补丁版本不同但通信协议相同时仍可联机。
- 宠联网或局域网联机期间，本机与远程宠物的右键菜单都会显示“退出房间”；点击后断开当前房间连接，但保留局域网监听和自动发现服务。
- 桌面端只允许一个 Electron 应用实例；重复启动会唤醒已有桌宠，若管理窗口已经打开则将其显示并聚焦。
- 本机宠物右键菜单可直接选择“隐藏桌宠”；托盘菜单会根据窗口状态显示“隐藏桌宠”或“显示桌宠”。隐藏不会退出应用，再次显示时不会抢占当前窗口焦点。
- 桌面安装版启动或每 30 分钟复查到新版本后，托盘会显示“更新到 vX.Y.Z…”，管理中心侧边栏底部右侧也会显示更新按钮；即使在首次提示中选择“稍后”，也可随时从这两个入口下载、校验并安装更新。
- 托盘菜单和宠物右键菜单中的“小游戏”只包含跳跃模式与滑雪大冒险；跳跃模式使用共享横向世界，Camera 始终让本机角色水平居中。按空格/向上键只赋予向上的初始速度，保留当前水平速度，提前松开会形成短跳；按住 A/左方向键只减速，按住 D/右方向键只加速，最低速度仍然向右，不会倒退；按住向下键或 S 下蹲。联机玩家会自动左右错开且不会互撞；滑雪大冒险进入后立即滑行，空格/向上键只跳跃，A/左方向键后翻，D/右方向键前翻；游戏中按 Escape 退出。弹弓属于默认桌面滚轮互动，不出现在菜单中。
- 托盘悬浮提示和菜单底部会显示当前应用版本号。
- 本机和远程宠物上方始终显示玩家的显示名称；可从管理中心“宠物属性”页面编辑，名称会持久保存并同步给已连接玩家。

网络服务开启时，PetHop 自动监听固定的 WebSocket 端口 `17654`，并通过 UDP `17655` 在局域网中发现其他设备。用户可在“局域网连接”页选择自动发现的设备，或手动输入对方 IP；双方同时发起连接时也只保留一个中继连接。开发模式下，“宠联网”页可接收公网房间完整 WebSocket 地址。`ws://` 不提供传输加密，联网功能目前只适合测试或可信网络；正式公网服务器应使用经过认证的 `wss://` 服务。

## 自定义宠物

内置角色“橘团”、“哆啦A梦”和“闪闪鼠”使用目录式 pethop v5。每个动作必须提供默认 `right`，并可提供最多八个方向；缺失的左侧方向由右侧素材水平镜像，其余缺失方向复用 `right`。v5 明确声明 `192×208` 逻辑网格和统一锚点，视觉帧使用独立图片，碰撞由可复用的 `collisionShapes` 与动画 `collisionTrack` 独立驱动。橘团、哆啦A梦与兼容 v4 的“闪送”使用协调的视觉安全区和碰撞尺度，网格外圈保留给特效、道具与动作伸展；睡眠等特殊体态允许有意缩小。

内置角色还包括快递企鹅“闪送”。应用启动时会自动扫描 `assets/pets/*/*.pet.json`；新增或移除一个完整宠物目录即可同步更新内置宠物，无需修改代码。托盘菜单“切换宠物”会同时列出内置宠物和已导入宠物；选择会自动保存。导入操作只把宠物安装到本地宠物库，不改变当前宠物，也不与切换操作混在一起。

从管理中心的“宠物包”页面可以把 `.pethop` 直接拖入窗口安装，也可以选择“导入宠物包”。`.pethop` 内部使用 ZIP 容器并包含 manifest 与全部图片帧；安装入口不再接受 `.zip` 或 `.pet.json`。包内可使用 `formatVersion: 5`、目录式 v4 或旧 atlas v3 manifest。完整 v5 规范见 [`docs/PET_PACKAGE_V5.md`](docs/PET_PACKAGE_V5.md)。旧格式说明保留在 [`docs/PET_PACKAGE_V4.md`](docs/PET_PACKAGE_V4.md)。

也可以把单个 `.pethop` 直接拖到桌面上的本机宠物身上：同 ID 已安装时更新包并立即替换当前宠物；尚未安装时先安装再立即切换。成功登记新版本后会删除该 ID 的旧哈希安装目录。拖到管理中心仍然只安装，不自动启用。

下面的 v4 清单仅用于说明旧格式仍兼容；新包请使用 v5：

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

上面的 v4 示例仍可导入；新 v5 包必须提供 `idle / walk / jump`、顶层 `collisionShapes`，每个动作必须包含 `directions.right`，并可提供最多八个方向。视觉帧只包含 `{ image }`；每个动画的 `collisionTrack` 以时间点引用独立 shape，并可禁用碰撞。完整 v5 示例见 [`examples/orange-owl/orange-owl.pet.json`](examples/orange-owl/orange-owl.pet.json)。

`.pethop` 必须且只能包含一个 `*.pet.json`，图片由动作帧的 `image` 字段相对引用。安装时只写入 manifest 和被引用的图片，不会执行包内脚本，也不会自动启用新宠物；安装成功后可从“切换宠物”选择。归档最大 10 MiB、解压后最大 10 MiB、文件数最多 256、单帧最大 2 MiB。安装完成后即使删除原文件，已导入宠物仍可继续使用。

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

连接建立后先发送 `hello`；宠联网的 `hello.asset` 和首次 `pet.snapshot.asset` 只携带 R2 `assetId`、SHA-256、MIME 与动画 profile，局域网则保留内联 Data URL。后续高频快照与姿态由中继合并为 `room.frame`。互动通过全部当前出站服务器连接立即发布 `pet.interaction`，再由服务器向房间广播；目标所有者应用远程拖拽或弹弓手势后持续发布权威快照，因此房间内所有玩家都能看到同一过程。断开后由主机发送 `pet.remove`。宠物所有者负责本机物理和状态机，接收端忽略批次中自己的回显，只映射其他宠物的坐标、插值和渲染。

WebSocket 的七种外层消息不包含开房或密码命令；这些操作由宠联网 HTTP API 与房间 URL/票据处理。Cloudflare 和 Node.js 两种服务端实现都必须保持协议 v21，并由服务端验证房间密码。当前设备身份仍为客户端自报，正式账号上线后还需验证账号与 `petId` 的归属。

## 项目结构

```text
src/
├── main.js              Electron 生命周期、窗口、托盘、IPC、宠物包
├── renderer.js          宠物状态机、输入和桌面领域适配
├── engine/
│   ├── game/            通用游戏运行时与 Planck 物理适配
│   ├── network/         快照插值与多人回放
│   ├── player/          角色 Sprite 与展示投影
│   └── scene/           场景、Canvas、渲染和 default 桌面场景
├── game/
│   ├── runner.js        固定步进的跳跃跑酷实现
│   └── ski-adventure.js 固定步进的确定性雪坡、滑雪和障碍实现
├── screen-space.js      相对显示器活动范围与联机坐标映射
├── network-manager.js   WebSocket v21 的通用中继、客户端、权威 lease 与校验
├── preload.js           桌宠覆盖层的安全 IPC 桥
└── management-preload.js 管理中心的安全 IPC 桥
ui/
├── src/App.svelte       管理中心应用壳与侧边导航
└── src/routes/          网络、宠物属性、宠物包、详情和设置页面
server/
├── cloudflare/          Petnet API Worker、Durable Object 与 R2 binding
├── main-server/         Node.js 兼容控制面
└── room-server/         Node.js 兼容房间节点
scripts/
├── dev.mjs              Vite 与 Electron 联合开发入口
├── desktop-mock.mjs     无 UI 的真实 Electron 桌宠客户端启动器
├── mock-client.js       协议级 Node 模拟客户端；用于网络与世界场景测试
└── network-smoke.js     两个网络管理器的端到端冒烟测试
test/                    Node 测试
docs/                    架构、状态机、协议和发布文档
```

本开源快照不包含 `landing/` 官网源码、历史安装包或生产签名与部署配置；[`docs/LANDING_DEPLOYMENT.md`](docs/LANDING_DEPLOYMENT.md) 仅保留部署说明。

## 文档

- [`DESIGN.md`](DESIGN.md)：产品取舍、窗口边界、权威归属和网络模型。
- [`CONTRIBUTING.md`](CONTRIBUTING.md)：本地运行、分支模型、提交前检查和 PR 约定。
- [`CONTEXT.md`](CONTEXT.md)：Scene、Authority、Replica、Presentation 等统一术语。
- [`docs/README.md`](docs/README.md)：按设计约定、协议格式、架构演进和服务端部署分类的完整索引。
- [`docs/STATE_MACHINE.md`](docs/STATE_MACHINE.md)：22 个宠物状态、转换条件和副作用。
- [`docs/NETWORK_PROTOCOL.md`](docs/NETWORK_PROTOCOL.md)：当前实际实现的 WebSocket v21 消息与处理规则。
- [`docs/GAME_FRAMEWORK.md`](docs/GAME_FRAMEWORK.md)：游戏模式分层、Runner 实现及联机扩展契约。
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)：局域网对等架构、Cloudflare 公网房间与服务边界。
- [`docs/EPHEMERAL_ROOM_SERVER.md`](docs/EPHEMERAL_ROOM_SERVER.md)：Cloudflare Room Service 与本地 Node.js 兼容服务。
- [`CHANGELOG.md`](CHANGELOG.md)：面向用户和开发者的重要变更记录。

## 分支与贡献

- `dev` 是日常开发主线，功能、修复、文档和素材更新以细粒度提交合入 `dev`。
- `main` 只保留经过验证的主线合并提交，用于发布；不接受直接开发 PR。
- 贡献者请从 `dev` 创建分支并向 `dev` 提交 PR，完整流程见 [`CONTRIBUTING.md`](CONTRIBUTING.md)。

## 构建与发布

```sh
# Windows x64 NSIS
npm run dist:win

# macOS Universal DMG 和 ZIP
npm run dist:mac
```

发布只从 `main` 进行，版本号以 `package.json` 为准，并同步 `package-lock.json` 根版本。维护者在 `main` 上推送匹配的 `vX.Y.Z` tag 后，GitHub Actions 构建 Windows 和 macOS 安装包并上传。未使用 Apple Developer 证书签名和公证的本地 macOS 构建可能被 Gatekeeper 拦截。

## 已知边界

- 默认 Electron LAN 模式无账号认证、TLS 强制、访问控制、NAT 穿透和反作弊；临时房间服务器只发放主客户端 lease，不执行权威物理。主客户端模型适合可信房间，反作弊与可信结果仍需专用服务器或中间件。
- 协议解析是手写的宽松运行时校验，尚无共享 JSON Schema。
- 接收端目前只验证 `state` 是字符串，没有验证它属于状态机枚举。
- `sling-moving` 已定义并可渲染，但当前代码没有进入该状态的生产转换。
- 自动测试覆盖网络冒烟和更新逻辑；状态机/物理主要依赖启动时自测。

## 许可证与源码

本仓库的软件代码采用 [AGPL-3.0-only](LICENSE)。素材和图标见 [素材说明](ASSET-NOTICE.md)。修改后通过网络向用户提供服务时，请按许可证第 13 条向这些用户提供该版本的对应源码。

本开源快照不包含官网源码、历史安装包或生产签名与部署流程。CI 仅进行检查、测试和 UI 构建。
