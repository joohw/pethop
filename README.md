# pethop

[![CI](https://github.com/joohw/pethop/actions/workflows/ci.yml/badge.svg)](https://github.com/joohw/pethop/actions/workflows/ci.yml)
[![License: AGPL-3.0-only](https://img.shields.io/badge/license-AGPL--3.0--only-blue.svg)](LICENSE)

[设计说明](DESIGN.md) · [贡献指南](CONTRIBUTING.md) · [文档索引](docs/README.md) · [更新日志](CHANGELOG.md)

一个运行在 Windows 10/11 和 macOS 上的 Electron 桌面宠物。它支持拖拽、弹弓发射、屏幕边缘与宠物间碰撞、自定义宠物图片，以及可信局域网内的多宠物互动。

官网源码位于 [`landing/`](landing/)，使用 Next.js 16、Vinext 和 Cloudflare Workers 构建，作为独立的 `pethop-landing` Worker 发布到 `https://pet-hop.online`；它和 `api.pet-hop.online` 的后端 Worker 分开部署。

> Electron `main` 的局域网模式仍是每个客户端同时充当 WebSocket 服务端和客户端。公网宠联网完全运行在 Cloudflare：独立 Worker 提供 API，每房间一个 Durable Object 提供 WebSocket 协调，R2 保存素材；Node.js 临时房间服务只保留为本地开发和协议互操作实现。生产域名固定为 `api.pet-hop.online`，当前登录仍不是正式账号认证。

## 当前能力

- 透明桌面覆盖层，支持多显示器和系统缩放。
- 显式有限状态机驱动待机、爬行、拖拽、瞄准、飞行、碰撞、落地、被锤和爱心反应。
- 弹弓是默认桌面场景中的显式功能，采用固定重力与全边界反弹的标准弹道；飞行中按水平速度使用左右移动状态，侧边反弹后立即换向。
- 本机宠物拥有自己的模拟权；运动状态按 50–100 ms 自适应发布，状态切换立即发布，静止时只保留周期关键帧。
- 局域网中继与宠物客户端解耦；服务机器上的宠物也作为普通客户端接入。局域网首次握手可内联 v4 ZIP bundle 或兼容 v3 atlas，宠联网会先按 SHA-256 上传到 R2，WebSocket 只传对象引用，接收端校验哈希后写入本地缓存。
- 每个网络状态帧携带当前皮肤的 `assetHash`；远端换宠物时会显示提示，素材更新不会回滚移动状态。
- 宠物间使用椭圆近似刚体碰撞；远程宠物的位置不会被本机直接改写。
- 支持 PNG、JPEG、WebP 帧素材；可安装的宠物包统一使用 `.pethop`。
- 内置 WebSocket 协议 v21，可同步 v3/v4/v5 宠物素材引用、桌面状态和互动；中继负责校验、恢复缓存、背压与压缩。
- 桌面互动支持移动、弹弓、捶打和爱心；可通过屏幕底部居中的 HUD 或悬停宠物时滚动滚轮切换。移动（抓取）按住拖动且不限制持续时间，捶打和爱心左键触发，弹弓可抓住本机或远程桌面宠物并以左键向后拖动瞄准。受击和弹弓流程中会锁定其他互动，受击结束、弹弓完成或取消后自动恢复移动。远程弹弓瞄准最多持续 5 秒。默认桌面由目标玩家自己的客户端按相对 UV 权威落位、计算弹射并模拟物理。
- 屏幕底部居中的 HUD 提供互动工具、更新提示以及“宠物”“联机”“系统设置”三个独立入口。
- 默认场景支持自动抓住左右屏幕边缘，并以镜像 Transform 共用一张贴墙姿态。
- 本版本不包含可玩的小游戏；桌面宠物、局域网/宠联网房间和桌面互动是全部运行时功能。
- 桌面安装版启动约 5 秒后检查新版本，并在持续运行期间每 30 分钟复查一次；发现更新时在本机宠物名称上方与 HUD 主栏显示更新入口。点击后由用户确认开始下载，下载百分比、SHA-256 校验和启动安装阶段会显示在 HUD 与宠物上方，更新期间不会继续显示可点击的“发现新版本”提示。安装包校验成功后会自动退出当前应用、静默安装并重新启动新版 pethop。

## 房间邀请链接

安装版会注册 `pethop://` 深链协议。进入房间后可点击“复制邀请链接”生成 `https://pet-hop.online/join/room_xxx`；接收方打开官网邀请页后会尝试唤醒已有的 pethop 实例（或启动应用），再打开宠联网页面并预填加入房间对话框。未安装时邀请页会保留 Windows 和 macOS 下载入口。应用不会自动加入，用户仍需确认；密码房的密码必须在本机输入，不得放进分享链接。

深链只接受单个合法 `roomId`，不会接受密码、连接票据、控制面地址或任意 WebSocket 地址。开发模式可用 `npx electron . "pethop://join?roomId=room_xxx"` 模拟冷启动；macOS 需要使用打包后的应用验证系统协议关联。

## 快速开始

需要 Node.js 22 和 npm。首次克隆后：

```sh
npm ci
npm start
```

开发 HUD 面板时使用：

```sh
npm run dev
```

该命令先以 watch 模式构建 HUD 面板资源，再启动 Electron，并默认连接线上宠联网控制面 `https://api.pet-hop.online`。该域名由 Cloudflare Worker 按 `roomId` 路由到对应 Durable Object，并返回兼容的绝对 WebSocket 地址；桌面端不感知服务端拓扑。`npm run dev` 不会启动云端或本地房间服务；需要测试 Node.js 兼容服务时，分别使用下方的 `npm run server` 和 `npm run room-server`。`ui/` 修改会重新生成自包含 `ui-dist/hud-panels.js`（含内联面板样式）并触发 Electron 重启；`src/`、`package.json` 或内置宠物资源修改后 Electron 也会自动重启。`npm run dev:ui` 只运行面板构建监听。

需要第二个真实客户端测试桌面交互时，可运行 `npm run mock:desktop`。该命令使用独立的临时 `userData` 和宠物身份，在不可见的 Electron `BrowserWindow` 中运行与正式桌宠相同的 preload、renderer、状态机、Canvas 物理和网络发布逻辑，并自动连接 `ws://127.0.0.1:17654`；主客户端会把它显示为远程宠物。可用 `npm run mock:desktop -- --id=beta --connect=ws://127.0.0.1:17654` 启动具名实例。它不显示 HUD、不打开 HUD 面板、没有本地中继或自动发现，也不检查更新；结束命令即可关闭实例。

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

官网（`landing/`）改动还需要运行它自己的检查；首次运行前先安装依赖：

```sh
npm ci --prefix landing
npm --prefix landing run check:cloudflare
```

该命令依次执行官网 lint、带渲染与路由断言的测试、`vinext check` 兼容性检查，以及针对生成的 `dist/server/wrangler.json` 的 `wrangler deploy --dry-run`。官网页面中的宠物画面对应应用实际内置的宠物包，素材与动画清单由 `landing/scripts/generate-assets.py` 生成；内置宠物素材或动作帧更新后需要重新生成并提交，测试会检查是否与桌面宠物包保持同步。

仓库还保留可独立运行的 Node.js 宠联网控制面与临时房间节点，仅用于本地联调和互操作测试：

```sh
PETHOP_ROOM_SECRET="replace-with-at-least-32-bytes" npm run room-server
PETHOP_CONTROL_SECRET="replace-with-at-least-32-bytes" npm run server
```

Node.js 控制面默认监听 `0.0.0.0:17000`，房间节点默认监听 `0.0.0.0:17001`，并继续支持节点调度与内存房间，但没有生产部署入口。Cloudflare Worker 的本地开发、Workers Builds 自动部署、R2/DO bindings、自定义域和 Cloudflare deployment 回滚方式见 [`docs/EPHEMERAL_ROOM_SERVER.md`](docs/EPHEMERAL_ROOM_SERVER.md)。HUD 面板不提供主服务器设置；正式版固定使用 `https://api.pet-hop.online`。开发环境可设置 `PETHOP_PETNET_CONTROL_SERVER_URL`，通过 `npm run dev` 启动时也可使用 `PETHOP_DEV_PETNET_CONTROL_URL=http://127.0.0.1:17000`。

启动应用后：

- 点击 HUD 左侧的“移动 / 弹弓 / 捶打 / 爱心”切换工具。右侧的“宠物”“联机”“系统设置”分别打开独立面板，点击其他入口可直接切换。再次点击当前入口或按 Esc 收起面板。
- 左键拖动宠物：自由移动。
- 默认桌面悬停本机或远程宠物时，滚轮可在“移动 / 弹弓 / 捶打 / 爱心”间切换，各模式显示对应指针。受击和弹弓进行中不能切换或触发其他互动，完成后自动恢复移动。素材加载失败时回退到系统光标。远程拖拽持续到松开，远程弹弓瞄准最长持续 5 秒。
- 滚轮切换到“弹弓”后，在本机或远程桌面宠物上向后拖动并松开：发射；房间内其他玩家会同步看到固定弹弓和拉伸中的皮筋，松手后改为显示目标所有者发布的权威飞行。目标宠物由自己的客户端模拟屏幕边界反弹，速度衰减到停止阈值后归零并走回弹射起点，再恢复移动；瞄准本机宠物时可按 Esc 取消。
- 右键本机宠物选择“设置”：直接在 HUD 隔离层打开设置面板。“避开系统栏”默认开启，也可按需关闭。
- 右键远程宠物：选择“锤一下”或“送爱心”。
- 在“联机”面板内选择“宠联网”创建或加入房间，选择“局域网”发现附近设备，或用 IP、主机名、WebSocket 地址手动连接。完整的宠联网房间 WebSocket 地址直连入口仅在开发模式显示。
- 点击“宠物”或右键菜单中的“宠物包管理”可打开宠物包列表。切换到“宠物属性”可修改显示名称。
- 联机使用的宠物 ID 由应用内部生成并管理。
- “宠物”面板的“宠物包”页可以导入、启用和删除已安装的宠物包。内置宠物不可删除；删除当前正在使用的已安装宠物时会自动切回默认宠物。宠物卡片悬停时会播放默认动画；详情页按宠物包实际提供的动作动态展示预览和动作名称。开发模式还可以切换显示各帧与 Canvas 引擎一致的 ellipse/polygon，生产构建不显示碰撞体调试控件。
- 鼠标悬停在桌面宠物上时，宠物会使用包内 `interact` 动画显示“开心”姿势；该反馈只覆盖当前显示，不会打断行走、飞行或其他物理状态。
- “局域网连接”标题下方会显示本机可用于连接的局域网 IPv4 地址；存在多个有效网卡时会全部列出，并排除 `198.18.0.0/15` 基准测试/虚拟隧道保留网段。
- “联机”面板中“局域网”页的自动发现开关默认开启，只控制 UDP 局域网发现。关闭后不会停止本机监听、断开现有连接或影响宠联网。选择会在下次启动时保留，旧版总网络开关设置会自动迁移。
- 在“联机 → 宠联网”点击“加入房间”后，会在面板内 Dialog 中填写房间 ID 和可选密码；加入成功后 Dialog 自动关闭。
- 在“联机 → 宠联网”点击“创建房间”后，会在面板内 Dialog 中填写可选密码；创建成功后 Dialog 自动关闭。
- 宠联网房间连接成功后，面板会隐藏创建和加入入口并显示“退出房间”；开发模式下的直连入口也会一并隐藏，退出后恢复这些入口，局域网连接不受影响。
- HUD 面板的成功和错误反馈使用面板内应用级 toast，在打开不同面板时仍由顶层统一展示；toast 使用深色背景与亮色文字，不显示图标。
- 宠联网和局域网出站连接共用双向 WebSocket 心跳与退避重连逻辑。自动发现连接会在重连时采用目标设备最近一次广播的地址，手动局域网连接与无密码宠联网房间复用原地址，带密码房间重新签发短期票据；主动点击“退出房间”或断开设备会停止对应重连。
- “联机 → 宠联网”会记住并显示最近一次成功连接的房间 ID；从创建或加入流程连接时，也会把密码写入 Electron `userData` 下的最近房间配置，以便一键再次加入。连接票据和房主凭据不会保存，该配置写入不属于开发重启监听范围。
- 联机时会在加入房间和切换宠物时同步当前宠物 bundle 引用与动画描述；其他设备按稳定的宠物实例 ID 分别显示素材，切换进度会显示在对应玩家上方，位置快照不会重复传输图片。
- “锤一下”会让目标宠物水平击退，不附加重力坠落；短暂受击后目标会使用走路动画返回受击位置。
- 局域网页既可连接自动发现的设备，也接受 `192.168.43.135`、`主机名:端口` 或完整 `ws://` / `wss://` 地址；裸 IP 和主机名默认使用端口 `17654`。宠联网页的开发直连入口也会识别这类裸局域网地址并自动切换到局域网连接；包含 `/v1/rooms/` 的地址仍按宠联网房间处理，带密码房间必须包含短期票据。
- 自动发现会按 `PROTOCOL_VERSION` 标记通信协议不兼容的设备并禁止连接；手动连接遇到协议不兼容时会停止重连，并提示将两端 PetHop 更新到支持相同通信协议的版本。应用补丁版本不同但通信协议相同时仍可联机。
- 宠联网或局域网联机期间，本机与远程宠物的右键菜单都会显示“退出房间”；点击后断开当前房间连接，但保留局域网监听和自动发现服务。
- 桌面端只允许一个 Electron 应用实例；重复启动会唤醒已有桌宠，并在有深链邀请时直接打开“联机 → 宠联网”。
- 应用不再创建系统托盘。关闭透明覆盖层或选择 “系统设置”中的“退出 PetHop”都会结束应用，再次启动会唤醒已有实例。
- 桌面安装版启动或每 30 分钟复查到新版本后，HUD 主栏会显示更新按钮；即使在首次提示中选择“稍后”，也可随时从该入口下载、校验并安装更新。
- 在“系统设置”中可查看应用版本、设置系统栏避让，多屏环境下还可切换活动显示器。
- 本机和远程宠物上方始终显示玩家的显示名称；可从 “宠物 → 宠物属性”编辑，名称会持久保存并同步给已连接玩家。

网络服务开启时，PetHop 自动监听固定的 WebSocket 端口 `17654`，并通过 UDP `17655` 在局域网中发现其他设备。用户可在“局域网连接”页选择自动发现的设备，或手动输入对方 IP；双方同时发起连接时也只保留一个中继连接。开发模式下，“宠联网”页可接收公网房间完整 WebSocket 地址。`ws://` 不提供传输加密，联网功能目前只适合测试或可信网络；正式公网服务器应使用经过认证的 `wss://` 服务。

## 自定义宠物

内置角色“橘团”和“闪闪鼠”使用目录式 pethop v5。每个动作必须提供默认 `right`，并可提供最多八个方向；缺失的左侧方向由右侧素材水平镜像，其余缺失方向复用 `right`。v5 明确声明 `192×208` 逻辑网格和统一锚点，视觉帧使用独立图片，碰撞由可复用的 `collisionShapes` 与动画 `collisionTrack` 独立驱动。橘团与兼容 v4 的“闪送”使用协调的视觉安全区和碰撞尺度，网格外圈保留给特效、道具与动作伸展；睡眠等特殊体态允许有意缩小。

内置角色还包括快递企鹅“闪送”。应用启动时会自动扫描 `assets/pets/*/*.pet.json`；新增或移除一个完整宠物目录即可同步更新内置宠物，无需修改代码。“宠物”面板与宠物右键菜单的“切换宠物”会同时列出内置宠物和已导入宠物；选择会自动保存。导入操作只把宠物安装到本地宠物库，不改变当前宠物，也不与切换操作混在一起。

从 HUD“宠物”面板的“宠物包”页可以把 `.pethop` 直接拖入面板安装，也可以选择“导入宠物包”。`.pethop` 内部使用 ZIP 容器并包含 manifest 与全部图片帧；安装入口不再接受 `.zip` 或 `.pet.json`。包内可使用 `formatVersion: 5`、目录式 v4 或旧 atlas v3 manifest。完整 v5 规范见 [`docs/PET_PACKAGE_V5.md`](docs/PET_PACKAGE_V5.md)。旧格式说明保留在 [`docs/PET_PACKAGE_V4.md`](docs/PET_PACKAGE_V4.md)。

也可以把单个 `.pethop` 直接拖到桌面上的本机宠物身上：同 ID 已安装时更新包并立即替换当前宠物；尚未安装时先安装再立即切换。成功登记新版本后会删除该 ID 的旧哈希安装目录。拖到“宠物 → 宠物包”仍然只安装，不自动启用。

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
主进程 NetworkService → PetNetworkClient
        ├── 连接远程 WebSocket 中继
        └── 可选的本地 PetRelayServer
```

连接建立后先发送 `hello`；宠联网的 `hello.asset` 和首次 `pet.snapshot.asset` 只携带 R2 `assetId`、SHA-256、MIME 与动画 profile，局域网则保留内联 Data URL。后续高频快照与姿态由中继合并为 `room.frame`。互动通过全部当前出站服务器连接立即发布 `pet.interaction`，再由服务器向房间广播；目标所有者应用远程拖拽或弹弓手势后持续发布权威快照，因此房间内所有玩家都能看到同一过程。断开后由主机发送 `pet.remove`。宠物所有者负责本机物理和状态机，接收端忽略批次中自己的回显，只映射其他宠物的坐标、插值和渲染。

WebSocket 的协议消息不包含开房或密码命令；这些操作由宠联网 HTTP API 与房间 URL/票据处理。Cloudflare 和 Node.js 两种服务端实现都必须保持协议 v21，并由服务端验证房间密码。当前设备身份仍为客户端自报，正式账号上线后还需验证账号与 `petId` 的归属。

## 项目结构

```text
src/
├── main.js              Electron 生命周期、窗口和应用服务装配
├── client-tools.js      客户端工具目录（move / slingshot / punch / heart）
├── client-control.js    统一客户端能力通道（invoke / snapshot / subscribe / on）
├── hud-model.js         HUD 视图状态模型（只依赖客户端通道）
├── hud.js               HUD DOM 投影与点击映射
├── hud-panel-host.js    HUD 独立面板挂载宿主
├── renderer.js          桌面模拟、输入、绘制与 HUD 装配
├── engine/
│   ├── network/         快照插值与多人回放
│   ├── player/          角色 Sprite 与展示投影
│   └── scene/           World、SceneRuntime、Scene/Character 模型、Canvas、渲染和 default 桌面场景
├── remote-character-system.js 远程角色副本、展示与插值
├── screen-space.js      相对显示器活动范围与联机坐标映射
├── network-protocol.js  桌面、Node 与 Cloudflare 共用的协议校验
├── network-client.js    出站连接、局域网发现与重连
├── network-relay.js     Node 中继、房间成员与权威状态
├── network-transport.js Node WebSocket 配置与帧解析
├── preload.js           桌宠覆盖层的安全 IPC 桥
ui/
├── src/PanelApp.tsx  单个 HUD 面板的独立外壳（无侧栏/路由）
├── src/hud-panels.ts    Shadow DOM 组件挂载与卸载
├── src/lib/panel-client.ts 面板到统一客户端通道的类型化适配
└── src/routes/          宠物、联机、系统设置及其内部页面
landing/                 官网（Next.js 16 + Vinext，独立的 pethop-landing Worker）
├── app/                 首页、房间邀请页、404、版本 API
├── components/          宠物帧动画、下载入口、互动展示与邀请操作
├── lib/                 宠物动作清单、文案、下载与房间契约
├── worker/              Cloudflare Worker 入口（下载重定向与部署标记）
├── public/              从桌面宠物包生成的精灵图、图标、OG 图、光标与字体
├── scripts/             素材生成脚本与生产冒烟脚本
└── tests/               渲染、路由契约与构建边界测试
server/
├── cloudflare/          Petnet API Worker、Durable Object 与 R2 binding
├── main-server/         Node.js 兼容控制面
└── room-server/         Node.js 兼容房间节点
scripts/
├── dev.mjs              HUD 面板构建监听与 Electron 联合开发入口
├── desktop-mock.mjs     无 UI 的真实 Electron 桌宠客户端启动器
├── mock-client.js       协议级 Node 模拟客户端；用于网络互动测试
└── network-smoke.js     两个网络管理器的端到端冒烟测试
test/                    Node 测试
docs/                    架构、状态机、协议和发布文档
```

官网源码 `landing/` 已包含在本仓库中，部署说明见 [`docs/LANDING_DEPLOYMENT.md`](docs/LANDING_DEPLOYMENT.md)。仓库仍不包含历史安装包、生产签名与生产部署凭据。

## 领域模型

Pethop 的运行时是纯 Electron + CommonJS + 原生 Canvas 实现，不依赖 Godot、Unity 或 Unreal 运行时，也不使用它们的脚本或场景系统。`World`、`Scene`、`Character` 等名称是项目自己的领域抽象，完整定义与代码映射见 [`CONTEXT.md`](CONTEXT.md)：

```text
World（显示拓扑、边界和坐标映射）
  └── Scene（一次活动场景实例）
        ├── SceneDefinition（规则、update/draw/input）
        ├── SceneContext（sceneId + sessionId + authority）
        └── Character（场景内的宠物实体）
              ├── Replica（权威状态缓存）
              └── Presentation（插值/渲染投影）
```

- `World` 只提供环境，不承载角色、规则或网络状态。
- `Client`、`ClientChannel`、`HUD` 与 `HudPanel` 属于客户端交互层：客户端能力由主进程和渲染侧 provider 拥有，HUD 与各独立面板只通过 `invoke / snapshot / subscribe / on` 调用和观察；具体定义见 [`CONTEXT.md`](CONTEXT.md)。
- 桌面弹弓属于 `default` 桌面场景的 `SceneDefinition` 互动规则；物理层只提供弹道、边界反弹和停止/返回机制。
- 未来的小游戏应作为一个特殊 `Scene`：拥有自己的 `SceneDefinition` 和独立物理规则；共享时由 `session-host` 权威模拟，其他客户端只消费 `authority.frame` / `checkpoint` 并做表现插值。当前桌面版本只运行 `default` 场景，不内置小游戏。
- 线协议仍保留 v21 的历史字段名（如 `petId`、`gameId`、`pet.snapshot`、`game.event`），它们在边界处映射为上述模型，不改变字段含义或触发协议升级。

Godot 风格只影响场景图命名和宠物包碰撞模型：`src/engine/scene/graph.js` 提供 `Node2D`、`CanvasItem`、`Actor2D`、`SpriteNode` 和 `CollisionShape2D`，v5 宠物包使用 `collisionShapes` 与 `collisionTrack` 的资源和轨道描述；这不是 Godot 引擎移植。

## 文档

- [`DESIGN.md`](DESIGN.md)：产品取舍、窗口边界、权威归属和网络模型。
- [`AGENTS.md`](AGENTS.md)：Agent 协作边界，明确所有 UI 均由人工在真实桌面环境验收。
- [`CONTRIBUTING.md`](CONTRIBUTING.md)：本地运行、分支模型、提交前检查和 PR 约定。
- [`CONTEXT.md`](CONTEXT.md)：World、Scene、Character、Pet、Actor、Replica、Presentation、Client、ClientChannel、HUD、HudPanel 统一领域模型及代码映射。
- [`docs/README.md`](docs/README.md)：按设计约定、协议格式、架构演进和服务端部署分类的完整索引。
- [`docs/STATE_MACHINE.md`](docs/STATE_MACHINE.md)：22 个宠物状态、转换条件和副作用。
- [`docs/NETWORK_PROTOCOL.md`](docs/NETWORK_PROTOCOL.md)：当前实际实现的 WebSocket v21 消息与处理规则。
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

- 默认 Electron LAN 模式无账号认证、TLS 强制、访问控制、NAT 穿透和反作弊；房间服务器只负责消息校验与转发，不执行权威物理。
- 协议解析是手写的宽松运行时校验，尚无共享 JSON Schema。
- 接收端目前只验证 `state` 是字符串，没有验证它属于状态机枚举。
- `sling-moving` 已定义并可渲染，但当前代码没有进入该状态的生产转换。
- 自动测试覆盖网络冒烟和更新逻辑；状态机/物理主要依赖启动时自测。

## 许可证与源码

本仓库的软件代码采用 [AGPL-3.0-only](LICENSE)。素材和图标见 [素材说明](ASSET-NOTICE.md)。修改后通过网络向用户提供服务时，请按许可证第 13 条向这些用户提供该版本的对应源码。

安装包、生产签名、证书与 Cloudflare 生产凭据不在仓库中；CI 只进行检查、测试与 UI 构建，不自动发布桌面端或官网 Worker。
