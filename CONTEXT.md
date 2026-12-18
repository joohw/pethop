# Pethop 领域模型

本文定义 Pethop 运行时统一的抽象语言。代码、测试和文档使用下列术语；历史协议字段（`petId`、`pet.snapshot`、`gameId` 等）继续作为 v21 线协议的兼容名称，不改变本模型的含义。

## 分层关系

```text
World（环境与坐标）
  └── Scene（一次运行中的场景实例）
        ├── SceneDefinition（该场景的规则与行为实现）
        ├── SceneContext（sceneId + sessionId + authority + lifecycle）
        └── Character（场景内的宠物实体，0..N）
              ├── Replica（本地保留的权威状态记录）
              └── Presentation（插值/渲染投影）
```

`World` 不依赖 `Scene`；`Scene` 组合一个 `World`、一个 `SceneDefinition` 和若干 `Character`；`Character` 通过 `Replica` 接收权威状态，再通过 `Presentation` 绘制。网络传输只负责把 `Character` 的权威状态编码为协议消息，不参与上述对象的业务解释。

## 术语

**World（世界）**:
一个场景运行所依赖的环境与坐标系，包括显示拓扑、边界和坐标映射。它不拥有角色、规则、会话或渲染。当前唯一的实现是运行时的桌面显示世界；`World` 只回答“在哪里”和“如何把显示局部位置映射为协议位置”，不回答“谁在这里”或“发生了什么”。
- 代码：`src/engine/scene/world.js` 的 `World`，在 renderer 中以 `world` 持有；宿主窗口和 GPU 绘制仍由 Canvas 视图负责。
- 避免：把 `World` 当作共享游戏状态；共享场景自己的模拟状态属于该场景的 `SceneDefinition` / `Replica`，不是 `World`。

**Scene（场景实例）**:
一次正在运行的场景生命周期，绑定一个 `World`、一个 `SceneDefinition`、一个 `SceneContext` 和当前的 `Character` 集合。客户端同一时刻只有一个活动 `Scene`。当前桌面版本只运行 `default` 桌面场景；共享场景能力保留在协议和引擎接口中，但客户端不注册可玩的小游戏。
- 代码：`SceneRuntime` 管理活动 `Scene`；`active` 对象使用 `sceneId`、`sessionId`、`definition`、`characters` 等字段。
- 避免：用 `game` 表示内部场景实例；把场景当作单个 UI 页面或坐标空间。

**SceneDefinition（场景定义）**:
某一种场景的规则与行为实现，提供 `update / draw / handleInput / publicPose` 等生命周期入口，但不直接访问网络、IPC 或渲染管线。`DefaultDesktopScene` 是默认桌面场景的 `SceneDefinition`。
- 代码：`src/engine/scene/default.js` 的 `DefaultDesktopScene`；`SceneRegistry` 按 `sceneId` 注册和创建定义实例。
- 避免：在 `SceneRuntime` 中直接写入具体场景规则；把资源、Canvas 或绝对桌面像素放入协议姿态。

**SceneContext（场景上下文）**:
活动场景的身份、生命周期和权威策略：`sceneId`、`sessionId`、`authorityMode`、`authorityPetId`、`authorityEpoch`。它描述“当前是哪一个场景、谁拥有最终决定权”，不持有角色数据或物理状态。
- 代码：`src/engine/scene/context.js` 的 `createSceneContext` / `SceneContext`。
- 避免：使用 “active game” 或把房间连接状态等同于场景上下文。

**Session（会话）**:
共享场景的一次具体实例标识（`sessionId`）。默认桌面场景使用固定 `desktop-default`；共享场景必须用 `sessionId` 区分同一 `sceneId` 的不同对局。会话不等同于房间：房间是传输/成员容器，一个房间可以承载场景会话，但模型上分开。
- 避免：把 `Room` 当场景或把 `sessionId` 当网络连接 ID。

**Authority（权威）**:
被授权决定一个 `Character` 规范状态的参与者。默认桌面场景采用 `owner` 权威（宠物所有者自己的客户端）；共享场景采用 `session-host` 权威（会话主客户端）。`authorityEpoch` 只在主客户端切换时递增。
- 避免：将“发送者”或“渲染端”直接当作权威；接收端本地碰撞或预览不得回写远程权威位置。

**Character（角色）**:
场景中的一个宠物运行时实体。它拥有稳定身份（线协议 `petId`）、所有者（`ownerId`）、显示名（`displayName`）、当前素材/皮肤、状态和变换。Character 是场景模拟与展示的主体；本地角色和远程角色只是同一实体的两种关系，不是两套类型。
- 代码：`SceneCharacterRegistry` 按 `petId` 维护场景角色元数据与持键状态；renderer 中使用本地角色状态和 `RemoteCharacterPresentationSystem` 管理的远程角色集合；远程角色记录保留 `petId` 作为线协议身份。
- 避免：把网络包中的 `actor` 当成第二套角色类型；把多个场景里同一只宠物的副本当成新的宠物身份。

**Pet（宠物）**:
用户拥有的产品对象与持久身份：宠物包/profile、素材哈希、默认显示名和本地库记录。Pet 在进入场景后表现为该场景中的 `Character`；`petId` 在 v21 协议中同时承载 Character 的稳定身份，`ownerId` 指向所属用户/设备。素材与动画 profile 属于 Pet/宠物包，不属于 World 或 Scene。
- 代码：`src/pet-state-model.js`、`src/pet-state-profile.js`、`src/pet-library.js`、`src/built-in-pets.js`、`src/remote-asset-cache.js` 以及 `pet.snapshot` 的素材字段。
- 避免：在不同场景切换时改变 `petId`；把素材图片放进每个高频状态帧。

**Actor（权威记录）**:
`Character` 在权威帧或共享场景权威模拟中的记录/副本，不是独立于 Character 的第三种实体。协议字段 `actorPetId`、`actorOwnerId`、`actor` 和 `authorityActors` 是 Character 权威记录的历史名称；内部只在共享场景兼容路径保留该术语，描述“某个 Character 在当前 authority epoch 下的模拟记录”。
- 代码：`SceneRuntime` 的 `authorityActors` 映射与 `authorityActorRecords()`；`engine/network/interpolation.js` 插值的是角色样本。
- 避免：把 Actor 当作可以独立于 Character 存在的身份；为 Actor 另建一套素材或 UI。

**Replica（副本）**:
本地保留的某个 `Character` 在某个场景上下文中的权威状态流（最后桌面快照、存在性提示或权威 actor 记录）。Replica 不是远程宠物本身，也不拥有渲染坐标变换之外的业务规则。
- 代码：`SceneReplicaStore`（`src/engine/scene/context.js`）；`RemoteCharacterPresentationSystem.replicas`。
- 避免：把本地插值/预测后的位置回写为 Replica；把桌面快照和共享场景权威帧混成一条流。

**Presentation（表现）**:
把 `Replica` 投影为当前帧可绘制状态的只读结果，包括网络插值、外推上限、动画选择和场景坐标到 Canvas 的投影。Presentation 可以为了流畅提前/延迟显示，但不能改变权威状态。
- 代码：`RemoteCharacterPresentationSystem`、`src/engine/player/presentation.js`、`src/pet-canvas-renderer.js`。
- 避免：把 Presentation 当作状态源；在 Presentation 中直接发送网络事件或修改远程权威位置。

**SceneCommand（场景命令）**:
发往某个 `Character` 的结构化输入意图，格式为 `{ control, phase, value?, data?, targetPetId? }`。传输层不解释 `jump`、`pet-grab` 等具体控制名，只按通用命令路由。
- 代码：`normalizeSceneInput` 与 `SceneCharacterRegistry.applyInput`。
- 避免：恢复字符串动作或 `game.input(action)` 旧入口。

**Interaction（互动）**:
桌面层的公开动作消息，当前白名单为 `punch`、`heart`、`grab`、`slingshot`；由发送方发往目标 `Character` 的所有者，最终状态仍由所有者通过后续 `pet.snapshot` 发布。Interaction 不是 `SceneCommand`，也不创建共享场景会话。

**Client（桌面客户端）**:
运行在用户桌面上的本地客户端，拥有场景运行、输入、显示与一组应用级能力。场景内的宠物模拟由 `Scene` 负责；切换宠物与显示器、管理宠物包、读写设置、连接/退出房间、安装更新和退出应用等属于 `Client` 能力，不属于场景规则，也不属于 HUD。
- 代码：`src/main.js` 持有应用级能力与权威客户端状态；`src/client-tools.js` 定义客户端工具目录；`src/renderer.js` 注册仅在渲染进程内可执行的工具 provider。
- 避免：把客户端能力写进 `DefaultDesktopScene` 或 HUD 组件；把 HUD 当成状态所有者。

**ClientChannel（客户端通道）**:
HUD、HUD 面板、调试控制台或未来原生 MVC 等交互入口与 `Client` 通信的唯一抽象：`invoke(method, payload)` 调用能力，`snapshot()` 读取当前客户端快照，`subscribe(listener)` 接收状态变化，`on(topic, callback)` 接收一次性客户端事件。命令统一返回 `{ ok, value }` 或 `{ ok: false, error }`；快照带单调递增的 `revision`，只描述状态，不携带 DOM、Canvas 或 Electron 对象。
- 代码：主进程 `src/client-control.js` 的 `ClientControlCenter`；`src/preload.js` 暴露 `window.pethopClient`；当前能力覆盖工具（`tools.activate`、`tools.cycle`）、宠物（`pet.activate`、`pet.remove`、`pets.list`、`pets.import`、`pets.importFile`）、设置（`settings.get`、`settings.setAvoidSystemBars`）、显示（`display.activate`）、网络（`network.*`）、更新（`update.install`）和退出（`app.quit`）。事件主题包括 `hud.open-panel`、`network.status`、`network.room-invite` 和 `pets.changed`。
- 避免：由 HUD 直接调用渲染函数、Electron API 或宠物方法；把 `ClientChannel` 当作网络协议。

**HUD（抬头式交互入口）**:
覆盖在桌面底部、由 `ClientChannel` 驱动的常驻交互入口。当前实现是底部居中的横向工具栏加可展开控制中心，负责呈现快照、收集用户意图和维护少量纯视图状态；不拥有宠物、场景、网络或设置状态。应用只有一个透明覆盖层，不再创建独立管理窗口；桌面其他 UI 都是 HUD 按需打开的独立面板。未来可由独立窗口、控制台或原生 MVC 使用同一通道替换。
- 代码：`src/hud-model.js` 的 `HudModel`（注入 `invoke / snapshot / subscribe / on` 客户端，维护面板开合、当前独立面板、pending、notice 等视图状态）；`src/hud.js` 的 `PetHudView`（DOM 投影与点击映射）；`src/hud-panel-host.js` 的 `HudPanelHost`（把独立面板挂载到 overlay 内的隔离层）。
- 避免：在 HUD 中直接修改宠物位置或工具状态；把 HUD 布局、样式或 DOM 结构放进客户端能力模型。

**HudPanel（HUD 独立面板）**:
由 HUD 入口按需打开的单一功能 UI，例如设置、宠物属性、宠物包、宠联网或局域网连接。每个面板是独立、可关闭的 Svelte 组件树，运行在同一透明覆盖层的隔离 Shadow DOM 层中；通过 `panel-client` 适配 `ClientChannel`，不拥有自己的 Electron 窗口、侧栏、路由或主进程 IPC。
- 代码：`ui/src/PanelApp.svelte`（单面板外壳与标题栏）；`ui/src/routes/` 下各功能组件；`ui/src/lib/panel-client.ts`（类型化的 `ClientChannel` 适配器）；`ui/src/hud-panels.ts`（Shadow DOM 挂载/卸载入口）。
- 避免：恢复独立 `BrowserWindow`、侧栏导航或 Hash Router；在面板中绕过 `ClientChannel` 调用 `ipcRenderer` 或直接读写主进程状态。

**ClientTool（客户端工具）**:
`Client` 提供给交互入口的一种操作模式，当前为 `move / slingshot / punch / heart`，分别映射到默认桌面场景既有互动动作 `grab / slingshot / punch / heart`。工具选择属于客户端输入意图，具体效果仍由 `DefaultDesktopScene`、状态机和角色物理产生。
- 代码：`src/client-tools.js` 的 `CLIENT_TOOLS`；`src/renderer.js` 的 `handleClientProviderCommand` 与既有 `desktopInteractionModes`。
- 避免：为 UI 工具另建一套场景规则或网络互动动作；把工具按钮状态当作场景状态。

## 代码命名映射

| 模型概念 | 当前代码入口 | 说明 |
| --- | --- | --- |
| World | `src/engine/scene/world.js` → `World` | 显示拓扑、边界和显示局部坐标映射 |
| Scene | `src/engine/scene/runtime.js` → `SceneRuntime`（活动实例 `sceneId`） | 唯一活动场景与生命周期 |
| SceneDefinition | `DefaultDesktopScene`；`SceneRegistry` | 规则、update/draw/input 实现 |
| SceneContext | `createSceneContext` | sceneId/sessionId/authority/lifecycle |
| Character | `SceneCharacterRegistry`；本地角色状态；`RemoteCharacterPresentationSystem.characters` | `petId` 是 Character 的线协议 ID |
| Pet | `pet-state-profile.js`、`pet-library.js`、宠物包资源缓存 | 持久身份与素材/profile |
| Replica | `SceneReplicaStore`；`RemoteCharacterPresentationSystem.replicas` | 权威状态缓存 |
| Presentation | `RemoteCharacterPresentationSystem`；`pet-canvas-renderer.js` | 插值与渲染投影 |
| SceneCommand | `normalizeSceneInput`；`SceneCharacterRegistry.applyInput` | 通用结构化输入 |
| Interaction | `PetNetworkManager.sendInteraction` / `validInteraction` | 桌面互动事件 |
| Client | `src/main.js`；`src/client-control.js`；`src/client-tools.js` | 本地客户端与能力所有者 |
| ClientChannel | `ClientControlCenter`；`window.pethopClient` | `invoke / snapshot / subscribe` 统一通道 |
| HUD | `src/hud-model.js` → `HudModel`；`src/hud.js` → `PetHudView` | 只依赖客户端通道的交互入口与视图模型 |
| HudPanel | `src/hud-panel-host.js` → `HudPanelHost`；`ui/src/PanelApp.svelte`；`ui/src/hud-panels.ts` | 单一功能的独立 HUD 面板，无独立窗口/路由 |
| ClientTool | `CLIENT_TOOLS`；`handleClientProviderCommand` | 客户端工具目录与渲染侧 provider |

## 兼容性边界

v21 线协议保留以下历史字段名，不在本版本重命名或升级协议：

- `hello.userId/petId` 和 `petId`：Character 的稳定线协议 ID。
- `pet.snapshot` / `pet.pose` / `pet.remove` / `pet.interaction`：消息类型名称。
- `game.event`、`gameId`、`actorPetId`、`actorOwnerId`、`authorityPetId`、`authorityEpoch`：共享场景协议的历史字段名；内部统一转换为 `sceneId` 和 Character 语义。
- `space.u/v`：默认桌面场景相对显示器活动矩形的归一化坐标；不是 World 像素坐标，也不是共享场景 transform。

后续若修改上述消息结构或改变字段语义，必须按协议兼容规则递增 `PROTOCOL_VERSION` 并同步更新 `docs/NETWORK_PROTOCOL.md`、`scripts/mock-client.js` 与 `scripts/network-smoke.js`。
