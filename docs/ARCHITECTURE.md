# 联网架构：当前实现与演进草案

> 本文区分当前已实现的局域网/临时房间架构与后续公网演进。当前线协议的准确字段与校验以 [NETWORK_PROTOCOL.md](NETWORK_PROTOCOL.md) 为准，宠物行为以 [STATE_MACHINE.md](STATE_MACHINE.md) 为准。

## 当前已实现：对等主机 + 客户端

桌面应用现在同时运行两个相互解耦的角色：

- 无宠物身份的 `PetRelayServer` 固定监听 `0.0.0.0:17654`，只负责握手校验、按 `petId` 缓存素材/最新状态和转发消息，不读取或模拟服务机器上的宠物。
- 服务机器上的宠物也是普通 `PetNetworkManager` 客户端，通过 `127.0.0.1` 连接本机中继；它与其他设备使用相同的 `hello`、状态和素材发布路径。
- 每台设备通过 UDP `17655` 广播与组播自动发现同一局域网中的 PetHop；用户在附近设备列表中点击连接，局域网页不接收手动服务器地址。
- 局域网页的自动发现开关默认开启且只控制 UDP 发现。关闭发现不会停止 WebSocket 监听、现有连接或宠联网。
- 默认桌面场景由宠物所有者权威模拟状态机、拖拽和弹射；Runner 与滑雪共享会话由房间选出的主客户端权威模拟所有参与者。
- 局域网中继按每只宠物独立缓存内联素材和最后状态；宠联网控制面把 v4 ZIP bundle 或兼容 v3 atlas 按 SHA-256 上传到 R2，房间节点只缓存 `assetId`、哈希、MIME 与 profile。图片字节不进入公网 WebSocket，高频姿态也不携带素材引用。
- `PetRelayServer` 不加载或运行任何小游戏实现。它按 `gameId` 维护会话、参与者、主客户端 authority epoch、最新 checkpoint 和有限事件尾部；主客户端退出时由中继迁移 lease，并要求新主先发布 checkpoint。新增或修改小游戏无需部署房间服务器。
- 互动采用可靠事件，目前仅允许 `punch`、`heart` 和 `grab`；`grab` 使用 `start/change/stop` 阶段，目标位置保持显示器可移动矩形内的局部 `u/v`，并由目标宠物所有者权威模拟，直到发起方发送 `stop` 或连接中断。
- 弹弓是 `default` 桌面场景中由用户显式启动的临时功能，不注册独立游戏场景，也不是拥有独立坐标的网络对象。它在飞行阶段关闭重力，使用固定恢复系数和全屏边界反弹；速度衰减到停止阈值后归零，再以 `sling-moving` 状态走回弹射起点并恢复普通桌面行为。
- 宠物初始状态为 `idle`；加载或切换角色素材不会隐式进入弹射状态。
- `punched-left`、`punched-right`、`heart`、抓取期间的 `drag-hold` 是正式同步状态，不是接收方自行显示的临时提示。
- 本机宠物将远程宠物副本作为圆形刚体，使用相对速度、弹性冲量、切向摩擦、穿透修正和接触去抖求解；远程宠物位置不会被本机直接改写。
- 桌面应用窗口不参与物理，也不再启动窗口扫描进程；场景边界只来自选中的物理显示器。
- 远程宠物首次出现时绑定到接收方选中的显示器，后续坐标只在该屏幕内按 `u/v` 映射；本地宠物也归属于用户选中的显示器。

该实现用于可信局域网验证玩法。它不具备账号认证、访问控制、TLS、NAT 穿透、邀请撤销和服务端反作弊能力，因此不应直接把端口暴露到公网。

Electron 主进程在初始化窗口和网络服务前获取单实例锁。后续启动不会创建第二套托盘、WebSocket 监听或桌宠状态机；它只通知已有实例显示桌宠，若管理窗口已经打开则显示并聚焦该窗口。

开发用无 UI 客户端通过 `npm run mock:desktop` 启动同一个 Electron 入口，但在请求单实例锁前切换到按 mock ID 隔离的临时 `userData`。它保留正式 preload、隐藏的桌宠 renderer、状态机、Canvas 物理及网络发布路径，仅在主进程生命周期适配层禁用窗口显示、托盘、管理中心、更新检查、本地中继和 UDP 发现，并主动连接指定 WebSocket。隐藏页面的 `requestAnimationFrame` 会被 Chromium 限频，因此无 UI 模式只为同一个 `CanvasRenderEngine` 注入 60 Hz timer 帧时钟，避免状态机、闲逛和远程弹弓物理变慢，不复制行为实现。这样远程拖拽和弹弓测试复用真实客户端代码；`scripts/mock-client.js` 仍保留为不运行 renderer 的协议级 Node 冒烟客户端。

## 管理中心

桌宠透明覆盖层继续使用 `src/index.html` 和原生 Canvas，不参与管理界面的路由或构建。独立的管理窗口由 `src/main.js` 创建，并使用 `src/management-preload.js` 暴露经过白名单约束的网络与宠物包 IPC。

管理界面位于 `ui/`，使用 Svelte 5、Vite 和 TypeScript，构建产物写入 `ui-dist/`。生产环境从本地构建产物加载；`npm run dev` 只启动 Vite 和 Electron，并连接 `https://api.pet-hop.online` 控制面。房间节点仍由控制面健康探测与调度，桌面端不保存节点目录。管理界面使用 Vite HMR；只有 `src/` 顶层的主进程、preload、桌宠 renderer、HTML 或 CSS 代码变化时才自动重启 Electron，资源、配置和运行时缓存变化不会触发重启。当前使用 Hash Router，以确保打包后的 `file://` 页面无需额外服务器也能直接访问：

- `#/petnet`：宠联网临时房间的创建、加入和连接状态；完整房间 WebSocket 地址直连入口仅在开发模式显示。
- `#/lan`：局域网发现与附近设备连接。
- `#/pet`：显示名称以及未来成长系统的页面入口。
- `#/pets`：宠物包列表、导入、启用和删除。
- `#/pets/:key`：单个宠物包详情。
- `#/settings`：应用信息和后续设置入口。

主进程仍是文件系统、宠物包安装和网络生命周期的唯一所有者。启动时由 `src/built-in-pets.js` 扫描 `assets/pets` 下每个直接子目录中的唯一 `.pet.json`，以 manifest 的 `id` 和 `name` 自动建立内置宠物目录；`orange-owl` 必须存在并保持默认回退。管理 renderer 不直接访问 Node API，不读取任意路径，也不能删除内置宠物或当前正在使用的宠物。

## renderer 内部引擎分层

渲染进程不使用 Node API，仍通过 preload 的最小 IPC 接口与主进程通信。Canvas 侧按以下层次组合：

- `renderer.js` 是组合根和桌面领域适配器：注册场景、处理输入、提供当前 Canvas 视口，并把网络快照转换为远程宠物副本；它不再实现重力、边界反弹或宠物碰撞公式。
- `engine/scene/context.js` 定义唯一活动的 `SceneContext`、桌面 owner / 共享场景 host 两种 authority policy，以及按 `sceneId + sessionId + petId` 隔离的 `SceneReplicaStore`。每个场景 actor 只能有一个权威位置流；Presence 只描述远端所在场景，不拥有位置。
- `engine/scene/render.js` 拥有唯一的帧循环。它先推进跨场景表现系统，再更新当前 `GameModeRuntime` 场景，然后通过 Canvas camera 绘制场景，最后执行对应的合成、发布和引擎 overlay。
- `engine/scene/canvas.js` 定义角色局部坐标、世界坐标、Canvas 坐标和 `CanvasCamera` 观察起点之间的投影，并负责将 camera 变换应用到一次世界绘制。
- `engine/scene/graph.js` 按 Godot 的 2D 职责提供 `Node2D`、可绘制的 `CanvasItem`、`Actor2D`、`SpriteNode` 和非绘制的 `CollisionShape2D`。宠物由“Actor2D → Sprite / CollisionShape2D / 道具”组成：Sprite 的 `grid/anchor` 只决定视觉局部画布，CollisionShape2D 持有独立的本地 Shape 并沿 Actor 的平移、旋转、缩放和翻转转换为世界形状。物理与网络位置仍表示角色实体中心，不改变协议坐标语义。
- 场景可通过 `GameModeRuntime.publicCamera()` 提供 camera 世界原点。Runner 与滑雪都让角色和障碍保留世界坐标，由 camera 跟随角色；Runner 的静态障碍由 `seed + world chunk` 纯函数生成，各客户端可在不同 camera 位置独立重建同一世界。默认桌面场景则把 camera 原点设为所选显示器活动区域原点。
- `engine/scene/physics.js` 在 camera 对应的世界区域内以固定 120 Hz 推进重力、速度积分、边界反弹和本地权威的椭圆碰撞；它不持有 DOM、Electron 显示器或网络对象。
- `desktop` 分支只发布普通桌面快照；`scene` 分支绘制同会话远程角色、场景内本地名称，并发布 `pet.pose`。新增场景复用 `scene` 分支，只有出现真正不同的合成策略时才注册新分支。
- `engine/player/sprite.js` 负责 v4 独立帧加载、v3 atlas 帧切分、动画回退、播放索引，以及 sprite 原生的 `grid / anchor` 几何。v5 的 `collisionShapes + collisionTrack` 独立于 SpriteFrames；运行时由 Actor 的 CollisionShape2D 持有 track 当前 shape；开发调试层从 CollisionShape2D 读取世界碰撞体、从 Sprite 节点读取逻辑网格和锚点。Sprite engine 不感知网络传输。
- `pet-canvas-renderer.js` 使用场景树组合本地/远程宠物、场景道具与 Sprite，并绘制名称、状态标签和爱心粒子；它不修改宠物位置或网络状态。Runner 与滑雪场景现有的程序化背景和角色绘制仍由各自场景拥有，后续可逐节点迁移到同一场景树，而无需改变帧循环。
- `remote-pet-system.js` 管理远程展示、命中测试和约 100 ms 桌面网络插值，并通过 `SceneReplicaStore` 隔离最后桌面快照、场景 Presence 与 authority actor。联网共享场景必须等待首个 authority frame/checkpoint 才原子进入 `scene` 展示；之后到达的 `pet.pose` 或桌面快照只能更新 Presence、缓存和素材，不能覆盖 authority 位置。
- `engine/network/interpolation.js` 提供与游戏规则无关的权威快照时间轴：按 `sceneTick` 缓冲和排序，延迟播放已知状态，递归插值连续字段、切换离散字段并识别大幅传送；它不创建场景实例，也不调用物理或碰撞。
- `engine/network/multiplayer-playback.js` 组合快照时间轴、到包间隔和抖动估计，在 80–180 ms 范围内自适应选择展示延迟，并把同一插值帧绑定给本机角色、其他 actor 和 Camera。小游戏不持有网络缓冲、ACK 或重排逻辑。
- `engine/network/prediction.js` 判定本地抓取预览何时被场景 authority 确认。无关的新帧不能结束预览；必须先看到同一 `grabId` 的权威抓取生命周期，或收到与最终释放锚点一致的权威位置。
- `engine/player/presentation.js` 把统一的 actor `pose.transform + state` 投影为只读展示 entity；`engine/scene/game-render.js` 统一角色变换、Sprite 绘制、HUD 和瞬态粒子文字。小游戏仅声明本机 entity/state 读取器以及游戏专属世界绘制。
- `engine/game/runtime.js` 的顶层 `SceneCoordinator` 负责唯一活动场景、`SceneContext` 生命周期、会话、authority policy、主客户端 epoch、结构化输入和主客户端 actor 副本；旧 `GameModeRuntime` 名称仅保留为兼容别名。它不持有 Canvas、插值算法或具体物理引擎。物理由权威场景自行创建和调用，场景通过状态导入导出接口接入 checkpoint/权威帧。

跨场景系统必须在引擎公共 update 阶段推进。例如远程姿态插值不能放进 `default` 场景，否则进入 Runner 或滑雪后会停止更新。场景分支只负责合成与发布策略，不拥有桌面物理和协议解析。

## 当前已实现：临时房间服务器 MVP

`server/main-server/` 是默认监听 `17000` 的控制面：签发设备会话、校验并上传 R2 素材、维护内存房间目录、定期采集房间节点荷载，并从 `PETHOP_ROOM_SERVER_URLS` 配置的健康节点中选择荷载最低者。`server/room-server/` 是默认监听 `17001` 的房间数据面，按 `roomId` 创建相互隔离的 `PetRelayServer`，并通过 `/healthz` 提供房间数、连接数、待加入房间数，以及消息/字节计数和速率、合帧数、背压丢帧数、事件循环延迟、CPU 与内存指标。控制面返回具体节点的绝对 WebSocket 地址，实时消息不经过控制面。Electron 自带的 LAN 中继仍使用 `17654`，renderer 和 preload 不承担任何宠联网服务器职责。

打包后的桌面客户端固定使用 `https://api.pet-hop.online` 作为控制面根地址。管理界面不展示或保存控制面设置；开发环境可通过 `PETHOP_PETNET_CONTROL_SERVER_URL` 注入测试控制面，未设置时同样使用线上地址。`npm run dev` 还接受便于本地启动的 `PETHOP_DEV_PETNET_CONTROL_URL`，并把它传给 Electron。当前生产部署以 `http://<房间公网 IPv4>:<端口>` 注册房间节点，使创建和加入响应返回对应的 `ws://` 直连地址，不要求房间域名。根域 `pet-hop.online` 保留给官网；房间节点取得域名和证书后再升级为 `https://` / `wss://`。

桌面端与中继端都会定期发送 WebSocket ping 并要求 pong；超时连接会被强制终止。局域网和宠联网出站连接共用主进程中的单一远端连接会话与退避重连流程，连接类型只提供可选的地址刷新策略。每个宠联网房间最多容纳 16 个完成 `hello` 的唯一 `petId`；房间节点在最后一条连接关闭后默认保留 3 分钟空房窗口。中继对普通状态快照和姿态执行 latest-wins，并将同一 50 ms 窗口内的最新状态合为 `room.frame`。共享游戏的 `input`、`authority.frame`、`checkpoint`、`scene.event` 和 `authority.change` 可靠即时转发：主客户端以 120 Hz 执行模拟、约 20 Hz 发布 actor 帧、每秒发布 checkpoint。房间服务只校验 authority epoch/tick 和缓存恢复流，不执行游戏物理或规则代码。

桌面端先以现有设备身份调用控制面的登录接口换取短期签名会话，再按 SHA-256 查询当前宠物素材是否已存在，仅在缺失时上传。对象键由 SHA-256 和 MIME 唯一派生并设置一年不可变缓存；四个内置宠物在控制面部署阶段由 workflow 预上传。加入响应会返回房间内当前素材清单，主进程并行下载、按 MIME 限制大小并复核哈希，再写入 `userData/petnet-assets`；当前素材准备和房间素材预取都完成后才建立 WebSocket。已加入房间后下载新成员或新宠物素材时，主进程通过受限 IPC 向 renderer 发布字节进度，远程宠物头顶显示实时百分比，完成素材解码后自动清除。客户端只信任控制面登录或素材接口返回的 R2 public base。创建接口支持可选房间密码：无密码房间允许裸 WebSocket 地址直接加入；带密码房间只保留带盐 scrypt 哈希，并为通过验证的客户端签发短期 HMAC 连接票据。控制面目录和节点房间当前都在内存中，尚无故障恢复；详细运行方式和安全边界见 [EPHEMERAL_ROOM_SERVER.md](EPHEMERAL_ROOM_SERVER.md)。

## 公网后续演进

产品进入公网阶段后，采用中心化 WebSocket 房间服务，不让普通用户直接暴露端口，也不把桌面画面传到网络。

推荐实现为：

- Electron 客户端负责本地物理、动画、屏幕边界、宠物碰撞和最终渲染。
- 每对情侣、同事或小组对应一个 `roomId`。
- 每个房间有一个有序的 WebSocket 协调单元，负责身份、在线状态、序列号、状态转发和断线恢复。
- 服务端在 MVP 阶段不逐帧模拟物理，只验证和转发状态快照。
- 图片不放进高频 WebSocket 消息；当前 R2 内容寻址与客户端本地缓存已经实现。后续只需把同一契约迁移到新的房间基础设施。

Cloudflare Durable Objects 的模型与此很贴合：一个 Durable Object 可以对应一个房间，串行协调多个客户端，并使用 WebSocket Hibernation 在空闲时休眠而不断开连接。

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

后续如果加入语音、大文件或高频双人小游戏，可以保留中心 WebSocket 做身份和信令，再为特定房间协商 WebRTC。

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

网络协议版本 8 在宠联网的 `hello.asset` 中传递 pethop v4 ZIP bundle 或兼容 v3 atlas 的 R2 内容引用。v4 `profile` 描述带逐帧 ellipse/凸 polygon 的独立动画帧与声明式状态转换；可信局域网仍可内联 Data URL。v7 及更早连接会在 `hello` 阶段被拒绝。弹弓视觉由 `default` 根据一级动画、状态和位置派生，不属于角色素材：

```json
{
  "type": "hello",
  "protocolVersion": 18,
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

客户端拥有当前宠物的模拟权。活跃弹射和游戏姿态最快每 50 ms、普通移动最快每 80 ms、其他反应最快每 100 ms 发布；状态切换和显示器拓扑变化立即发布，运动未超过阈值时抑制重复帧，并至少每 2 秒补一帧关键帧。接收端插值显示：

```json
{
  "type": "pet.snapshot",
  "protocolVersion": 18,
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
- 弹弓通过普通 `pet.snapshot.state` 公开弹射流程；`sling-ready` 表示可以开始蓄力，`aim-*` 表示正在瞄准，进入飞行姿态后完成发射。它不产生 `pet.pose` 游戏会话。
- 协议不传递独立弹弓坐标、图片或其他发射器配置；每条消息只有当前场景的一套位置。默认场景的 `pet.snapshot` 使用显示器局部 UV；Runner 与滑雪的 `pet.pose` 由该场景的 `SceneCoordinateSystem` 编码为完整世界 `transform`，camera 仅是本机渲染属性。未进入同一会话时若要显示“游玩中”，使用接收端缓存的最后一份桌面快照，不在场景消息中夹带另一套坐标。
- `sentAt` 用于延迟估算，不直接相信客户端时间决定胜负。
- 普通桌宠以客户端所有权为准；抢夺或传送时由服务端发放短期 `leaseToken`。
- 接收端保留 100–150 ms 插值缓冲，短暂断网时使用最后速度外推，随后平滑停下。
- 状态枚举和协议版本必须独立于 UI 文案。
- 高频位置可使用二进制编码；房间控制、邀请和错误信息继续使用 JSON。

## 小游戏演进

当前主线已经加入传输无关的 `GameModeRuntime`、固定步进 Runner 和 `game.event` 信封；其边界及尚未实现的多人部分见 [GAME_FRAMEWORK.md](GAME_FRAMEWORK.md)。

### 阶段 1：桌宠串门

- 邀请码/房间链接
- 在线状态
- 宠物进入对方桌面
- 状态、位置和素材同步
- 断线重连与最后状态恢复

### 阶段 2：轻互动

- 抚摸、投食、表情、礼物
- 双人弹射目标
- 同事房间的宠物追逐
- 互动事件由服务端排序，物理仍由本地渲染

### 阶段 3：可信主客户端小游戏（当前基础已实现）

- 房间服务器保持无游戏规则的通信转发层
- 房间中继发放主客户端 lease，校验 epoch/tick，缓存 checkpoint 与事件尾部
- 主客户端消费结构化输入并模拟所有 actor，不直接采用普通客户端位置
- 可信结算、反作弊、长期回放和观战仍需后续专用服务器或中间件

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
