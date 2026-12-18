# 联网架构：当前实现与演进草案

> 本文区分当前已实现的局域网/临时房间架构与后续公网演进。当前线协议的准确字段与校验以 [NETWORK_PROTOCOL.md](NETWORK_PROTOCOL.md) 为准，宠物行为以 [STATE_MACHINE.md](STATE_MACHINE.md) 为准。

## 桌面端模块与调用关系

下图中的实线表示调用方向，虚线表示事件、快照或可选的本地中继。三个面板共用同一个透明覆盖层。

```mermaid
flowchart TB
  subgraph R[渲染进程]
    HUD[HUD 工具栏] --> Model[HudModel]
    Model -.当前面板.-> Host[HudPanelHost]
    Host --> Panels[宠物 / 联机 / 系统设置]
    Panels --> Adapter[panel-client]
    Model --> SDK[Client SDK]
    Adapter --> SDK
    Renderer[renderer.js] --> SDK
    Renderer --> Input[桌面输入与远程手势]
    Renderer --> Sim[桌面模拟]
    Input --> Sim
    Sim --> Controllers[互动 / 弹弓 / 状态机]
    Sim --> Physics[物理引擎]
    Renderer --> Draw[精灵与 Canvas 绘制]
    Renderer --> Publisher[姿态发布]
  end
  SDK --> Bridge[Preload · pethopClient]
  Input --> Native[Preload · desktopPet]
  Publisher --> Native
  subgraph M[Electron 主进程]
    Bridge --> IPC[Overlay Client Bridge]
    IPC --> Center[ClientControlCenter]
    Center -.事件与快照.-> IPC
    Center --> Pet[PetService]
    Center --> Network[NetworkService]
    Center --> Update[UpdateService]
    Center --> Main[main.js 窗口与系统操作]
    Pet -->|切换素材| Network
    Network --> Rooms[RoomService]
    Rooms --> Client[PetNetworkClient]
    Network --> Client
    Native --> Main
    Main --> Network
    Client -.远程副本.-> Remote[Remote Pet Bridge]
    Remote -.远程数据.-> Native
    Client -.可选注入.-> Relay[PetRelayServer]
  end
  Client --> Protocol[network-protocol.js]
  Relay --> Protocol
  Node[Node 房间服务] --> Relay
  Worker[Cloudflare 房间服务] --> Protocol
```

- HUD 模型依赖注入的客户端接口。React 面板通过 `panel-client.ts` 使用 `window.petClient`，挂载依赖 Shadow DOM 和宿主提供的关闭回调。换宿主时需要提供这些接口。
- 普通命令由 `overlay-client-bridge.js` 验证来源后派发，工具命令交给渲染端 provider 执行。鼠标穿透、原生菜单、拖入文件和高频同步继续使用 `desktopPet` 专用接口。
- preload 的订阅返回取消函数。面板卸载时清理自身订阅，覆盖层在 `pagehide` 停止帧循环、取消输入监听和计时器、释放 HUD 及 IPC 订阅。主进程在退出时解除桥接和网络监听。
- `network-client.js` 负责连接、发现、心跳和重连。只有需要本地监听的宿主才注入 `network-relay.js` 中的中继。两者共用 `network-transport.js` 的 Node WebSocket 配置，Cloudflare 在 `protocol.mjs` 处理运行时特有的帧读取。两端使用同一份消息校验规则。

## 当前已实现：对等主机 + 客户端

桌面应用现在同时运行两个相互解耦的角色：

- 无宠物身份的 `PetRelayServer` 固定监听 `0.0.0.0:17654`，只负责握手校验、按 `petId` 缓存素材/最新状态和转发消息，不读取或模拟服务机器上的宠物。
- 服务机器上的宠物也是普通 `PetNetworkClient` 客户端，通过 `127.0.0.1` 连接本机中继；它与其他设备使用相同的 `hello`、状态和素材发布路径。
- 每台设备通过 UDP `17655` 广播与组播自动发现同一局域网中的 PetHop；用户在附近设备列表中点击连接，局域网页不接收手动服务器地址。
- 局域网页的自动发现开关默认开启且只控制 UDP 发现。关闭发现不会停止 WebSocket 监听、现有连接或宠联网。
- 当前桌面客户端只运行默认桌面场景，由宠物所有者权威模拟状态机、拖拽和弹射。协议层保留共享场景 authority 校验框架，供旧客户端兼容和未来场景扩展，但本版本不注册或运行任何小游戏。
- 局域网中继按每只宠物独立缓存内联素材和最后状态；宠联网控制面把 v4 ZIP bundle 或兼容 v3 atlas 按 SHA-256 上传到 R2，房间节点只缓存 `assetId`、哈希、MIME 与 profile。图片字节不进入公网 WebSocket，高频姿态也不携带素材引用。
- `PetRelayServer` 不加载任何具体玩法实现。它仍在协议层按 `gameId` 维护兼容的会话、参与者、authority epoch、最新 checkpoint 和有限事件尾部；当前桌面客户端不产生这些事件，只有旧客户端或协议测试会使用。
- 互动采用可靠事件，目前仅允许 `punch`、`heart` 和 `grab`；`grab` 使用 `start/change/stop` 阶段，目标位置保持显示器可移动矩形内的局部 `u/v`，并由目标宠物所有者权威模拟，直到发起方发送 `stop` 或连接中断。
- 弹弓是 `default` 桌面场景中由用户显式启动的临时功能，不注册独立游戏场景，也不是拥有独立坐标的网络对象。它在飞行阶段关闭重力，使用固定恢复系数和全屏边界反弹；速度衰减到停止阈值后归零，再以 `sling-moving` 状态走回弹射起点并恢复普通桌面行为。
- 宠物初始状态为 `idle`；加载或切换角色素材不会隐式进入弹射状态。
- `punched-left`、`punched-right`、`heart`、抓取期间的 `drag-hold` 是正式同步状态，不是接收方自行显示的临时提示。
- 本机宠物将远程宠物副本作为圆形刚体，使用相对速度、弹性冲量、切向摩擦、穿透修正和接触去抖求解；远程宠物位置不会被本机直接改写。
- 桌面应用窗口不参与物理，也不再启动窗口扫描进程；场景边界只来自选中的物理显示器。
- 远程宠物首次出现时绑定到接收方选中的显示器，后续坐标只在该屏幕内按 `u/v` 映射；本地宠物也归属于用户选中的显示器。

该实现用于可信局域网验证玩法。它不具备账号认证、访问控制、TLS、NAT 穿透、邀请撤销和服务端反作弊能力，因此不应直接把端口暴露到公网。

Electron 主进程在初始化窗口和网络服务前获取单实例锁。应用只维护一个透明覆盖层窗口；后续启动不会创建第二套 HUD、窗口、WebSocket 监听或桌宠状态机，只通知已有实例显示桌宠，并在有房间深链时直接在 HUD 中打开联机面板的宠联网页。

开发用无 UI 客户端通过 `npm run mock:desktop` 启动同一个 Electron 入口，但在请求单实例锁前切换到按 mock ID 隔离的临时 `userData`。它保留正式 preload、隐藏的桌宠 renderer、状态机、Canvas 物理及网络发布路径，仅在主进程生命周期适配层禁用窗口显示、HUD 交互、HUD 面板、更新检查、本地中继和 UDP 发现，并主动连接指定 WebSocket。隐藏页面的 `requestAnimationFrame` 会被 Chromium 限频，因此无 UI 模式只为同一个 `CanvasRenderEngine` 注入 60 Hz timer 帧时钟，避免状态机、闲逛和远程弹弓物理变慢，不复制行为实现。这样远程拖拽和弹弓测试复用真实客户端代码；`scripts/mock-client.js` 仍保留为不运行 renderer 的协议级 Node 冒烟客户端。

## 客户端通道与 HUD

系统托盘与独立管理窗口都已完全移除。透明覆盖层窗口同时承载 Canvas 桌宠、底部 HUD 和按需打开的 HUD 独立面板；HUD 是主要交互入口。客户端能力、HUD 和面板互不拥有状态：切换宠物、显示器、管理宠物包、读写设置、连接/退出房间、安装更新、退出应用和选择交互工具都是 `Client` 能力；HUD 及各面板只是通过统一通道调用能力并渲染快照/局部视图的入口。

- 主进程 `src/client-control.js` 的 `ClientControlCenter` 注册能力，统一返回 `{ ok, value }` 或 `{ ok: false, error }`，生成带递增 `revision` 的客户端快照并广播给已授权的 preload。
- `src/client-contract.ts` 定义命令参数与成功返回值、事件载荷和快照结构。新增能力时同步更新契约与主进程注册，并在主进程校验外部参数。
- `src/client-sdk.js` 将 preload 的 `window.pethopClient` 封装成 `window.petClient`，供 Renderer、HUD 和面板共用。SDK 合并并发快照读取，按 `revision` 忽略迟到的旧状态。身份和更新进度来自快照，实时姿态、原生菜单和鼠标穿透仍走桌宠专用通道。
- 渲染进程专属的能力（当前为 `tools.activate`、`tools.cycle`）由主进程作为代理，把请求通过 preload 转给渲染侧注册的 provider；`ClientControlCenter` 不直接调用 Canvas 或状态机内部函数。
- 工具目录位于 `src/client-tools.js`：`move / slingshot / punch / heart` 映射到既有桌面互动动作 `grab / slingshot / punch / heart`。工具选择是客户端输入意图，仍由默认桌面场景、状态机和物理产生实际效果。
- 主进程通过 `client:event` 发布事件，当前主题包括 `hud.open-panel`、`network.status`、`network.room-invite`、`pets.changed`；`invoke` 成功后也会递增快照 `revision` 并广播。
- HUD 拆为 `src/hud-model.js` 的 `HudModel` 与 `src/hud.js` 的 `PetHudView`：前者只持有客户端快照、当前独立面板、pending 和错误提示等视图状态，并只调用注入的客户端通道；后者只负责 DOM 投影和点击映射。HUD 不直接访问 Electron、Canvas 或渲染函数。
- HUD 常驻选中显示器的底部居中位置（在 `workArea` 内避开任务栏和 Dock）。透明窗口默认保持点击穿透，只有鼠标移入 HUD、已打开面板或宠物等可交互区域时才暂时接管点击；HUD 的悬停、工具切换和面板展开不触发宠物输入或滚轮切换。
- 系统托盘 API 已从主进程移除。关闭透明覆盖层或选择“系统设置”中的“退出 PetHop”都会结束应用；旧的“隐藏桌宠后从托盘恢复”路径不再存在。

## HUD 独立面板

桌宠透明覆盖层继续使用 `src/index.html` 和原生 Canvas。所有非桌宠 UI 都是同一个覆盖层内的 HUD 独立面板，而不是独立 `BrowserWindow`、侧栏应用或 Hash Router 页面；因此不存在 `managementWindow` 或 `management-preload.js`。

面板源码位于 `ui/`，使用 React 19、Vite 和 TypeScript，构建为单个自包含的 `PetHudPanels` IIFE 包 `ui-dist/hud-panels.js`；面板 CSS 以 `?inline` 方式注入 Shadow DOM，不需要额外样式文件或 `file://` 样式请求。`src/index.html` 在覆盖层内加载该产物；`HudPanelHost` 在 `#hud-panel-layer` 的 Shadow DOM 中挂载 `PanelApp`，按当前面板 id 渲染独立功能组件。`ui/src/hud-panels.ts` 只导出 `open / close / activePanelLayer`，不假定宿主是 Electron 窗口。

HUD 工具栏直接打开三个独立面板，同一时间显示一个。再次点击当前入口、按 Esc 或关闭面板都会返回桌面。子页面只在各自面板内切换。

- `pet`（宠物）提供宠物包和宠物属性。宠物包支持导入、启用、删除和查看详情，宠物属性可编辑显示名称。
- `network`（联机）提供宠联网和局域网。收到房间邀请时切换到宠联网并打开加入对话框。完整房间 WebSocket 地址直连入口仅在开发模式显示。
- `settings`（系统设置）提供显示器切换、系统栏避让、版本信息和退出应用。

每个功能面板通过 `ui/src/lib/panel-client.ts` 的类型化适配器调用 `window.petClient`；面板组件不读取 Node API、不直接访问任意路径，也不维护自己的主进程 IPC 通道。`PanelApp` 仅提供当前单面板的标题、关闭按钮、滚动条、header action 和 toast，不提供跨面板导航壳。

`npm run dev` 先以 Vite build watch 生成面板产物，再启动 Electron；`ui/` 产物变化和 `src/` 顶层代码变化都会触发 Electron 重启。`npm run dev:ui` 只监听面板构建。主进程仍是文件系统、宠物包安装和网络生命周期的唯一所有者。启动时由 `src/built-in-pets.js` 扫描 `assets/pets` 下每个直接子目录中的唯一 `.pet.json`，以 manifest 的 `id` 和 `name` 自动建立内置宠物目录；`orange-owl` 必须存在并保持默认回退。面板 renderer 不直接访问 Node API，不读取任意路径，也不能删除内置宠物或当前正在使用的宠物。

## renderer 内部引擎分层

渲染进程不使用 Node API，仍通过 preload 的最小 IPC 接口与主进程通信。Canvas 侧按以下层次组合：

- `renderer.js` 负责装配场景、帧循环、HUD 和跨进程订阅。`desktop-input.js` 处理工具与指针，`remote-grab-gesture.js` 维护发起方的抓取预览、限频和释放确认。
- `desktop-simulation.js` 推进固定步长模拟。`pet-state-machine.js` 处理状态转换，`interaction-controller.js` 处理互动和接收方抓取，`slingshot-controller.js` 管理弹射、取消和返回。远程拖拽释放位置保留到 `desktop-snapshot-publisher.js` 实际发出快照为止。
- `desktop-coordinates.js` 提供桌面与网络坐标映射，`desktop-sprites.js` 解析动画及碰撞形状，`desktop-drawing.js` 组织绘制。
- `engine/scene/context.js` 定义唯一活动的 `SceneContext`、桌面 owner / 共享场景 host 两种 authority policy，以及按 `sceneId + sessionId + petId` 隔离的 `SceneReplicaStore`。每个场景 actor 只能有一个权威位置流；Presence 只描述远端所在场景，不拥有位置。
- `engine/scene/render.js` 拥有唯一的帧循环。它先推进跨场景表现系统，再更新当前 `SceneRuntime` 的活动场景定义，然后通过 Canvas camera 绘制场景，最后执行对应的合成、发布和引擎 overlay。
- `engine/scene/canvas.js` 定义角色局部坐标、世界坐标、Canvas 坐标和 `CanvasCamera` 观察起点之间的投影，并负责将 camera 变换应用到一次世界绘制。
- `engine/scene/graph.js` 按 Godot 的 2D 职责提供 `Node2D`、可绘制的 `CanvasItem`、`Actor2D`、`SpriteNode` 和非绘制的 `CollisionShape2D`。宠物由“Actor2D → Sprite / CollisionShape2D / 道具”组成：Sprite 的 `grid/anchor` 只决定视觉局部画布，CollisionShape2D 持有独立的本地 Shape 并沿 Actor 的平移、旋转、缩放和翻转转换为世界形状。物理与网络位置仍表示角色实体中心，不改变协议坐标语义。
- `engine/scene/world.js` 的 `World` 负责显示拓扑、界面边界和显示局部坐标映射；renderer 用它替换分散的桌面显示判断，不把角色、规则或网络状态放进世界对象。
- 场景可通过 `SceneRuntime.publicCamera()` 提供 camera 世界原点。当前默认桌面场景把 camera 原点设为所选显示器活动区域原点；保留接口以便未来场景提供自己的世界坐标原点。
- `engine/scene/physics.js` 在 camera 对应的世界区域内以固定 120 Hz 推进重力、速度积分、边界反弹和本地权威的椭圆碰撞；它不持有 DOM、Electron 显示器或网络对象。
- renderer 当前只注册 `desktop` 分支，绘制本地/远程桌面宠物并发布普通桌面快照；协议中保留的 `pet.pose` 和跨场景展示能力不在本版本启用。
- `engine/player/sprite.js` 负责 v4 独立帧加载、v3 atlas 帧切分、动画回退、播放索引，以及 sprite 原生的 `grid / anchor` 几何。v5 的 `collisionShapes + collisionTrack` 独立于 SpriteFrames；运行时由 Actor 的 CollisionShape2D 持有 track 当前 shape；开发调试层从 CollisionShape2D 读取世界碰撞体、从 Sprite 节点读取逻辑网格和锚点。Sprite engine 不感知网络传输。
- `pet-canvas-renderer.js` 使用场景树组合本地/远程宠物与 Sprite，并绘制名称、状态标签和爱心粒子；它不修改宠物位置或网络状态。
- `remote-character-system.js` 的 `RemoteCharacterPresentationSystem` 管理远程角色展示、命中测试和约 100 ms 桌面网络插值，并通过 `SceneReplicaStore` 保留最后桌面快照。旧协议或未来共享场景的 Presence/authority 隔离结构继续保留，但当前桌面客户端只使用桌面快照并忽略远程 `pet.pose`。
- `engine/network/interpolation.js` 提供与游戏规则无关的权威快照时间轴：按 `sceneTick` 缓冲和排序，延迟播放已知状态，递归插值连续字段、切换离散字段并识别大幅传送；它不创建场景实例，也不调用物理或碰撞。
- `engine/network/multiplayer-playback.js` 保留通用快照时间轴与抖动缓冲实现，供协议兼容测试和未来场景使用；当前桌面客户端不启动多人 authority 时间轴。
- `engine/player/presentation.js` 把统一的 actor `pose.transform + state` 投影为只读展示 entity，供协议兼容和未来场景使用。
- `engine/scene/runtime.js` 的顶层 `SceneRuntime` 负责活动场景、`SceneContext` 生命周期和默认桌面场景的 update/draw/input 转发；`SceneRegistry` 注册场景定义，`SceneCharacterRegistry` 管理场景角色，`CharacterPoseBinding` 绑定角色姿态，`RemoteCharacterPoseBuffer` 缓存远程角色姿态；保留会话与 authority policy 数据结构以兼容协议。它不持有 Canvas、插值算法或具体物理引擎。
- 统一的领域模型（World、Scene、SceneDefinition、Character、Pet、Actor、Replica、Presentation、SceneCommand、Client、ClientChannel、HUD、HudPanel）及其代码映射见 [CONTEXT.md](../CONTEXT.md)。

跨场景系统必须在引擎公共 update 阶段推进，例如远程宠物插值和远程拖拽预览不能塞进默认桌面物理 tick。场景分支只负责合成与发布策略，不拥有桌面物理和协议解析。

## 公网托管：两个独立的 Cloudflare Worker

公网部署拆成两个互不耦合的发布单元，而不是把官网、API 和长连接放进同一个 Worker：

- `landing/` 是 Vinext 全栈站点，由独立的 `pethop-landing` Worker 与 Workers Static Assets 托管 `pet-hop.online`。`www` 若启用需另配 custom domain 或重定向规则。邀请页、下载重定向和版本查询需要服务端路由，因此不迁成纯静态 Cloudflare Pages 项目。
- `server/cloudflare/` 是独立的 `pethop-backend` API Worker，通过 `api.pet-hop.online` 提供登录、素材、房间 HTTP API 和 WebSocket 升级。它不承载官网静态资源。
- 每个 `roomId` 通过 Durable Object namespace 映射到唯一的房间对象。该对象串行处理成员、单调序列、latest-wins 合帧、互动、游戏 authority/checkpoint/event tail，并使用 WebSocket Hibernation 在空闲时释放计算实例而不主动断开客户端。
- 宠物 bundle/atlas 继续通过 R2 binding 按 SHA-256 内容寻址。图片字节不进入高频 WebSocket 消息。

```mermaid
flowchart LR
  Browser[浏览器] --> Landing[Landing Worker + Static Assets]
  Electron[Electron 客户端] -->|HTTPS API / WSS| API[Petnet API Worker]
  API --> R2[(R2 素材)]
  API -->|IP / 用户 / 房间配额| Guards[AbuseGuard DO namespace]
  API -->|roomId| Rooms[Durable Objects namespace]
  Rooms --> R1[Room DO A]
  Rooms --> R2DO[Room DO B]
```

两个 Worker 从同一仓库独立部署。`pethop-backend` 通过 Cloudflare 原生 Workers Builds 连接 `joohw/pethop`，以 `main` 为生产分支、`/server/cloudflare` 为根目录，依次运行 `npm run check && npm test` 和 `npm run deploy`；官网使用自己的发布配置。Cloudflare 账号、运行时 secrets 和自定义域切换见 [EPHEMERAL_ROOM_SERVER.md](EPHEMERAL_ROOM_SERVER.md)，官网发布见 [LANDING_DEPLOYMENT.md](LANDING_DEPLOYMENT.md)。

打包后的桌面客户端固定使用 `https://api.pet-hop.online`，因此只要 Cloudflare Worker 保持现有 HTTP 响应与 `/v1/rooms/{roomId}` WebSocket 路径兼容，DNS/custom-domain 切换不要求桌面端发版。所有公网地址使用 `https://` / `wss://`。Electron 自带的 LAN 中继仍使用 `17654`，renderer 和 preload 不承担任何宠联网服务器职责。

桌面端和房间协调器保持协议 v21。每个房间最多容纳 16 个完成 `hello` 的唯一 `petId`；普通状态快照按 50 ms 窗口 latest-wins 合为 `room.frame`，可靠互动即时转发。Cloudflare 房间将实时广播与持久化解耦：普通高频状态最长约 2 秒写一次检查点，素材变更、会话生命周期与断开清理立即持久化。协议层仍接受旧客户端的 `pet.pose` / `game.event` 并执行同样的 authoritativeness 校验和恢复缓存，但当前桌面客户端不发送这些事件，也不运行共享游戏模拟。

桌面端先以现有设备身份换取短期签名会话，再按 SHA-256 查询当前宠物素材，仅在缺失时上传。加入响应返回当前素材清单，主进程下载、限制大小、复核哈希并写入 `userData/petnet-assets`，素材准备完成后才建立 WebSocket。创建接口支持可选房间密码；密码验证与短期票据由 API/房间对象处理，明文密码不进入邀请链接或 WebSocket 消息。登录、创建、密码票据、素材读写、房间状态/密码删除和 WebSocket 升级先经过按 location 的快速限流，再由按 HMAC(IP)、会话用户或房间分片的 SQLite `AbuseGuard` Durable Object 执行全局一致的分钟/日硬配额；这个 namespace 与实时房间 namespace 隔离，不进入 WebSocket 状态帧热路径。

### Node.js 兼容实现

`server/main-server/` 和 `server/room-server/` 只保留为本地开发与协议互操作测试实现。前者默认监听 `17000`，签发设备会话、上传 R2、维护内存目录并调度节点；后者默认监听 `17001`，按 `roomId` 创建内存 `PetRelayServer`。它们的房间和目录会随进程重启丢失，不是 Cloudflare 生产拓扑的一部分，也没有生产部署 workflow。

## 公网后续演进

Cloudflare 部署解决房间协调、连接托管、素材存储和控制面基础限流，但不会自动补齐正式账号、反作弊、WebSocket 消息级防滥用或可信玩法结果。应用内限流在 Worker 启动后才执行，仍需费用告警，并可在边缘 WAF 增加前置保护。后续应加入账号与宠物归属验证、连接/消息限流、滥用审计和房间级可观测性。若未来加入语音、大文件或更高频实时协作场景，可保留中心 WebSocket 做身份和信令，再为特定房间协商 WebRTC。

参考：

- [Cloudflare Durable Objects WebSockets](https://developers.cloudflare.com/durable-objects/best-practices/websockets/)
- [Cloudflare WebSocket Hibernation 示例](https://developers.cloudflare.com/durable-objects/examples/websocket-hibernation-server/)
- [WebRTC 信令说明](https://developer.mozilla.org/en-US/docs/Web/API/WebRTC_API/Signaling_and_video_calling)

## 为什么第一版不直接用 P2P

WebRTC DataChannel 可以作为未来选项，但第一版不值得优先：

- 两端仍需要中心信令服务。
- NAT、防火墙和企业网络可能要求 TURN 中继。
- 邀请、在线状态、重连、封禁、房间权限和多成员互动仍需要服务端。
- 当前同步数据很小，中心 WebSocket 的带宽不是瓶颈。

后续如果加入语音、大文件或高频实时协作场景，可以保留中心 WebSocket 做身份和信令，再为特定房间协商 WebRTC。

## 桌面空间同步

不要直接发送绝对像素坐标。每个客户端先发布自己的桌面拓扑：

```json
{
  "virtualBounds": { "width": 3840, "height": 1080 },
  "displays": [
    {
      "displayId": "local-only-id",
      "role": "primary",
      "x": 0,
      "y": 0,
      "width": 1920,
      "height": 1080,
      "scaleFactor": 1,
      "workArea": { "x": 0, "y": 0, "width": 1920, "height": 1032 }
    }
  ]
}
```

宠物位置使用“显示器局部归一化坐标”：

```json
{
  "displayRole": "primary",
  "displayWidth": 1920,
  "displayHeight": 1080,
  "petWidth": 78,
  "petHeight": 84,
  "u": 0.32,
  "v": 0.78,
  "velocityU": 0.18,
  "velocityV": -0.41
}
```

映射原则：

1. 远程宠物首次出现时，以接收方鼠标所在显示器作为它的本地活动屏幕。
2. `u/v` 唯一表示宠物在“屏幕尺寸减去角色可见宽高”后的实际可移动矩形内的位置；横向计算包含角色宽度，纵向计算包含角色高度，因此 `0/1` 在不同宽高比屏幕上仍对应视觉边缘。
3. 对方无论有几块屏幕，都只把当前宠物的 `u/v` 投影到这块活动屏幕，并使用远端角色自身的透明像素轮廓计算边距。
4. 宠物可见轮廓被约束在活动屏幕边界内，不允许远程宠物跨越本地显示器；没有整屏中心坐标的兼容分支。
5. 活动屏幕被移除时自动改选当前可用屏幕，并保持 `u/v`。
6. 碰撞只在接收方本地重新计算；不要同步窗口标题、窗口坐标或桌面内容。
7. Electron 提供的显示器和窗口坐标均为 DIP；Windows 缩放和 macOS Retina 像素密度不应再手动乘除 `scaleFactor`。
8. 显示器切换、macOS 显示器原点偏移和联网映射必须共享同一套相对活动矩形。默认活动矩形使用完整显示器边界；开启“避开系统栏”后，Windows 使用 `workArea` 避开任务栏，macOS 只扣除顶部菜单栏并继续允许覆盖 Dock。所有模式都要再扣除宠物包全部动画帧合并后的透明轮廓；禁止使用图片矩形中心或单一帧中心代替实际透明轮廓中心。

## 状态同步协议

### 宠物包与握手

网络协议版本 21 在宠联网的 `hello.asset` 中传递 pethop v4 ZIP bundle 或兼容 v3 atlas 的 R2 内容引用。v4 `profile` 描述带逐帧 ellipse/凸 polygon 的独立动画帧与声明式状态转换；可信局域网仍可内联 Data URL。v20 及更早连接会在 `hello` 阶段被拒绝。弹弓视觉由 `default` 根据一级动画、状态和位置派生，不属于角色素材：

```json
{
  "type": "hello",
  "protocolVersion": 21,
  "userId": "user_xxx",
  "petId": "pet_xxx",
  "displayName": "示例用户",
  "asset": {
    "hash": "...",
    "mimeType": "application/zip",
    "assetId": "pet-assets/sha256/ab/abcdef...zip",
    "profile": {
      "formatVersion": 4,
      "id": "example-pet",
      "name": "示例宠物",
      "defaultAnimation": "idle",
      "states": {
        "idle": {
          "animation": { "frames": [{ "image": "./states/idle/000.webp", "collider": { "type": "ellipse", "radiusX": 0.34, "radiusY": 0.41, "offsetX": 0, "offsetY": 0.04 } }], "fps": 4, "playback": "loop" },
          "transitions": ["move-right"]
        },
        "move-right": {
          "animation": { "frames": [{ "image": "./states/move-right/000.webp", "collider": { "type": "polygon", "points": [{ "x": -0.3, "y": -0.4 }, { "x": 0.3, "y": -0.4 }, { "x": 0.35, "y": 0.4 }, { "x": -0.35, "y": 0.4 }] } }], "fps": 10, "playback": "loop" },
          "transitions": ["idle"]
        }
      }
    }
  }
}
```

角色素材引用只在握手、首次快照或宠物包变更时发送，并按 `petId` 暂存在房间中继内存；高频快照不重复携带引用，bundle/atlas 字节保存在 R2。`petId` 是设备上的宠物实例身份，宠物包的 `profile.id` 是可共享的类型身份，二者不能混用。每个网络状态帧只携带当前素材的 `assetHash`，让状态 tick 始终能引用确定的皮肤。素材哈希变化独立于状态 `seq` 处理，换肤不会回滚坐标或场景进度。当前状态 collider 只参与本地物理解算；显示器局部 `u/v` 仍基于全部动画透明轮廓的合并外包络，避免状态变化改变坐标基准。

客户端拥有当前宠物的模拟权。活跃弹射最快每 50 ms、普通移动最快每 80 ms、其他反应最快每 100 ms 发布；状态切换和显示器拓扑变化立即发布，运动未超过阈值时抑制重复帧，并至少每 2 秒补一帧关键帧。接收端插值显示：

```json
{
  "type": "pet.snapshot",
  "protocolVersion": 21,
  "roomId": "room_xxx",
  "petId": "pet_xxx",
  "ownerId": "user_xxx",
  "seq": 1842,
  "sentAt": 1785200000000,
  "state": "fly-fall-right",
  "stateAgeMs": 230,
  "space": {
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
  "direction": 1,
  "animationSeed": 71642,
  "asset": {
    "assetId": "pet-assets/sha256/ab/abcdef...webp",
    "hash": "abcdef...",
    "mimeType": "image/webp"
  }
}
```

协议规则：

- `seq` 防止乱序消息覆盖新状态。
- 弹弓通过普通 `pet.snapshot.state` 公开弹射流程；`sling-ready` 表示可以开始蓄力，`aim-*` 表示正在瞄准，进入飞行姿态后完成发射。当前桌面端不发送 `pet.pose`。
- 协议不传递独立弹弓坐标、图片或其他发射器配置；每条消息只有当前场景的一套位置。默认场景的 `pet.snapshot` 使用显示器局部 UV；协议保留的 `pet.pose` 由场景自己的 `SceneCoordinateSystem` 编码为完整世界 `transform`，camera 仅是本机渲染属性。当前桌面端只使用默认场景。
- `sentAt` 用于延迟估算，不直接相信客户端时间决定胜负。
- 普通桌宠以客户端所有权为准；抢夺或传送时由服务端发放短期 `leaseToken`。
- 接收端保留 100–150 ms 插值缓冲，短暂断网时使用最后速度外推，随后平滑停下。
- 状态枚举和协议版本必须独立于 UI 文案。
- 高频位置可使用二进制编码；房间控制、邀请和错误信息继续使用 JSON。

## 共享场景协议保留

当前主线只包含默认桌面场景和桌面互动，不再内置可玩的小游戏。`pet.pose` 与 `game.event` 作为已发布的协议消息继续由中继校验和转发，以便旧客户端兼容和未来需要时扩展共享场景；`engine/scene/runtime.js` 提供默认桌面场景所需的通用调度骨架，但不注册任何小游戏实现。

未来若重新引入共享场景，仍沿用以下约束：

- 房间服务器保持无具体玩法规则的通信转发层。
- 房间中继发放主客户端 lease，校验 epoch/tick，缓存 checkpoint 与事件尾部。
- 主客户端消费结构化输入并模拟所有 actor，不直接采用普通客户端位置。
- 可信结算、反作弊、长期回放和观战需要独立的权威中间件。

## 安全边界

- 远端用户只能发送经过协议验证的宠物事件，不能执行脚本、读取窗口或控制鼠标。
- 自定义图片需要限制尺寸、格式和文件大小，并在服务端重新编码。
- 房间必须有成员身份和撤销机制；邀请链接需要过期时间。
- 日志不记录窗口标题、桌面截图和绝对本地路径。
- 所有 WebSocket 使用 TLS，并为每次连接签发短期令牌。

## 推荐技术路线

MVP 推荐：

- 房间与 WebSocket：Cloudflare Workers + Durable Objects Hibernation
- 用户与关系数据：D1、PostgreSQL 或现有身份服务
- 图片：R2 或兼容 S3 的对象存储
- 客户端协议：TypeScript + JSON Schema/Zod

如果团队更熟悉传统 Node.js，也可以先部署单实例 `ws`/Socket.IO 服务验证产品，但应尽早把房间状态抽象成独立 actor，避免扩容时依赖单进程内存。
