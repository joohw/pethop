# 场景与宠物本体解耦开发计划

## 1. 背景

当前代码存在两套相邻但不同的心智模型：

- 弹射由 `PetStateMachine`、宠物物理和 `renderer.js` 中的渲染分支驱动。
- 跳跃与滑雪由 `GameRegistry`、`GameModeRuntime` 和各自游戏类驱动。

从用户视角看，弹射、跳跃和滑雪都是宠物进入的一种玩法环境。后续还需要下载包含图片和代码的玩法包，并在联网时处理未安装玩法的客户端。继续沿用“宠物状态 + 游戏模式”两套入口，会让资源、输入、联网和生命周期继续分叉。

本文建议统一采用以下术语：

- **宠物本体（Pet Core）**：宠物身份、外观、基础碰撞体、可执行动作和本机所有权。
- **场景（Scene）**：规则、世界、障碍、计分、出生和死亡等玩法环境。
- **场景包（Scene Package）**：可安装、校验和缓存的场景分发单元，包含 manifest、图片等资源及受限代码。
- **场景会话（Scene Session）**：某个场景的一次运行实例及其参与者。

弹射、跳跃和滑雪作为首批内置场景。术语统一不等于一次性重写；弹射可以先通过适配器接入场景运行时，再逐步迁移物理和渲染职责。

## 2. 目标

1. 场景不直接读取或修改 `renderer.js` 中的全局 `pet`、`fsm`、`sprite`、`desktop`。
2. 宠物本体不知道 Runner、Ski Adventure、石头、分数或场景规则。
3. 场景只能通过稳定、受限的端口读取宠物视图并发出动作意图。
4. 三个内置场景使用同一注册、进入、更新、渲染、输入、退出和联网生命周期。
5. 场景资源与宠物素材分开管理，不进入高频宠物快照或场景事件。
6. 未安装或版本不兼容的场景事件被安全忽略，不影响宠物本体、当前场景和连接。
7. 玩家死亡和复活属于场景内的参与者状态，不结束共享场景，也不影响其他玩家。
8. 为未来可下载场景包建立安全边界，但第一阶段只运行随客户端发布的可信内置代码。

## 3. 非目标

- 本计划不同时实现中心房间、账号、密码、匹配或权威服务器。
- 第一阶段不开放任意远程 JavaScript 执行。
- 不把宠物所有权交给场景或远端客户端；本机仍只模拟自己的宠物。
- 不改变显示器局部可移动区域 `u/v` 坐标模型，不同步绝对桌面像素。
- 不要求第一阶段就把 `renderer.js` 拆成多个进程或引入前端框架。

## 4. 当前耦合与风险

### 4.1 `renderer.js` 是组合根也是领域实现

`renderer.js` 当前同时负责：

- 宠物状态、物理、碰撞、姿态和绘制。
- 显示器选择与坐标映射。
- 鼠标和键盘输入判断。
- 游戏注册、启动和停止。
- 游戏与普通桌宠渲染分支切换。
- 宠物快照和游戏事件网络桥接。

这使场景切换依赖全局分支，例如 `gameRuntime.active`。新场景容易继续直接引用宠物内部状态。

### 4.2 游戏直接依赖宿主对象

Runner 和 Ski Adventure 的工厂直接接收 `viewport` 和 `sprite`。这虽然简单，但让场景知道宿主如何保存宠物图片和显示器信息，难以替换资源来源、渲染远端玩家或加载场景包。

### 4.3 弹射仍是宠物状态

弹弓显示依赖 `sling-ready`、`sling-moving` 和 `aim-*`，飞行又复用宠物状态机。直接把这些状态改名或搬走会同时影响输入、渲染、物理和网络快照，迁移风险最高。

### 4.4 整局失败不适合多人场景

现有小游戏以 `game-over` 表示碰撞结果。多人场景中，一个玩家撞到石头只能改变该玩家的生命周期；共享地形、其他玩家和会话必须继续。

## 5. 目标架构

```text
Electron 主进程 / preload
          │
          ▼
Renderer Composition Root
├── Pet Core
│   ├── PetIdentity
│   ├── PetAppearance
│   ├── PetBody / PetMotion
│   └── PetRenderer
├── Scene Host
│   ├── SceneRegistry
│   ├── ScenePackageStore
│   ├── SceneRuntime
│   ├── SceneInputRouter
│   └── SceneEventRouter
└── Adapters
    ├── CanvasRenderPort
    ├── DisplayViewportPort
    ├── PetActorPort
    ├── AssetResolverPort
    └── NetworkScenePort
          │
          ▼
Scene implementations
├── slingshot
├── runner
└── ski-adventure
```

依赖方向必须保持：

```text
具体场景 → Scene API ← 宿主适配器 → Pet Core
```

场景不能反向导入宠物实现。Pet Core 也不能按 `sceneId` 编写规则分支。

## 6. 职责和数据所有权

### 6.1 Pet Core 拥有

- `ownerId`、`petId` 和本机/远端身份。
- 宠物图片、名称和基础碰撞体。
- 宠物本体可表达的姿态与动作能力。
- 本机宠物的实际位置、速度和所有者权威。
- 与场景无关的互动，如 `punch`、`heart`、`grab`。

Pet Core 不拥有：

- 当前雪坡、障碍、关卡种子和分数。
- 场景级 `ready`、`playing`、`finished`。
- 玩家在某个场景中的死亡、复活倒计时和出生点。

### 6.2 Scene Runtime 拥有

- 已安装场景目录及兼容版本。
- 当前 `sceneId`、`sceneVersion`、`sessionId` 和生命周期。
- 本地与远端参与者在该会话中的场景状态。
- 场景事件序号、去重和路由。
- 场景资源解析上下文。

### 6.3 具体场景拥有

- 世界规则、地形、障碍、计分和固定步进模拟。
- 出生点、死亡条件、复活规则和场景内碰撞。
- 场景特有渲染与音效。
- 将输入动作解释为场景意图。

具体场景不能拥有或改写全局宠物资料，也不能直接发送 WebSocket 消息。

## 7. 核心接口草案

接口先用 CommonJS/普通 JavaScript 实现，不引入 TypeScript 或构建步骤。

### 7.1 场景 manifest

```js
{
  sceneId: 'ski-adventure',
  version: '1.0.0',
  protocolVersion: 1,
  name: '滑雪大冒险',
  entry: 'index.js',
  capabilities: ['canvas-2d', 'pet-actor', 'scene-events'],
  assets: [
    {
      id: 'mountains',
      path: 'images/mountains.png',
      mediaType: 'image/png',
      size: 84231,
      hash: 'sha256:...'
    }
  ]
}
```

`sceneId` 是协议兼容面。manifest 校验成功只表示包结构合法，不表示代码可以安全执行。

### 7.2 `SceneRegistry`

```js
registry.register(manifest, factory);
registry.has(sceneId, protocolVersion);
registry.describe(sceneId);
registry.create(sceneId, sceneContext);
```

注册表保存 manifest 和工厂，不保存活动会话。重复 ID、非法版本和不满足能力要求的场景必须拒绝注册。

### 7.3 `SceneContext`

场景工厂只能收到受限上下文：

```js
{
  session: {
    sceneId,
    sceneVersion,
    protocolVersion,
    sessionId,
    seed,
    role
  },
  viewport: {
    bounds(),
    worldToScreen(point),
    screenToWorld(point)
  },
  localActor: PetActorPort,
  participants: ParticipantReadPort,
  assets: AssetResolverPort,
  events: SceneEventPort,
  clock: FixedStepClockPort
}
```

上下文不暴露 `window.desktopPet`、`ipcRenderer`、Node API、文件路径或原始 WebSocket。

### 7.4 `PetActorPort`

场景通过意图驱动本机宠物：

```js
{
  identity(),
  appearance(),
  collider(),
  snapshot(),
  command({
    kind: 'set-motion',
    position,
    velocity,
    pose,
    collisionEnabled
  })
}
```

实现要求：

- 只有本机 actor 端口接受命令。
- 远端 participant 只提供只读快照。
- 命令字段使用白名单并做数值、范围和频率校验。
- 场景姿态使用场景局部名称或通用 pose 描述，不把 `runner-*`、`ski-*` 加回全局 `State`。
- Pet Core 对命令做最终约束；场景不能获得可变 `pet` 对象引用。

### 7.5 场景生命周期

```js
{
  load(),
  enter(),
  update(fixedDt),
  draw(renderPort),
  handleInput(input, context),
  receive(event),
  exit(reason),
  unload()
}
```

生命周期规则：

- `load` 只解析已校验资源，不开始会话。
- `enter` 创建场景局部世界和参与者状态。
- `exit` 必须释放输入占用、计时器和场景局部引用。
- `unload` 后不得继续发布事件或驱动宠物。
- 切换场景按 `exit → unload → load → enter` 执行；失败时回到默认桌面场景。

## 8. 玩家死亡与复活模型

共享场景状态与玩家状态必须分开：

```js
scene.phase = 'running';

participant.lifecycle = {
  phase: 'alive', // alive | dead | respawning
  diedAtTick: null,
  respawnAtTick: null,
  invulnerableUntilTick: null
};
```

滑雪场景撞到石头后的首个实现：

1. 只把碰撞玩家切换为 `dead`。
2. 玩家角色闪烁数次；闪烁是视觉效果，不改变共享场景时钟。
3. 死亡期间忽略该玩家的移动、跳跃、计分和再次碰撞。
4. 其他玩家、地形、障碍和会话继续运行。
5. 以逻辑 tick 计算 3 秒复活时间，不依赖各客户端墙钟。
6. 到达复活 tick 后，在左上角固定的场景局部出生点上方生成角色。
7. 角色从上向下跳入，并获得短暂无敌保护，避免落点连续死亡。
8. 死亡和复活事件必须带 `actor`；远端只更新该参与者副本。

建议领域事件：

```text
participant.died
participant.respawn-started
participant.respawned
```

事件载荷包含权威逻辑 tick、出生点标识和必要状态，不同步逐帧闪烁。加入或重连时使用参与者状态快照恢复，而不是依赖重放每个视觉事件。

## 9. 场景事件与缺包行为

运行时内部事件统一为：

```js
{
  sceneId: 'ski-adventure',
  sceneVersion: '1.0.0',
  protocolVersion: 1,
  sessionId: '...',
  eventId: '...',
  actor: {
    ownerId: '...',
    petId: '...'
  },
  seq: 18,
  kind: 'participant.died',
  payload: {
    tick: 4200,
    respawnAtTick: 4560
  }
}
```

接收顺序：

1. 网络层验证外层消息、大小和基础字段。
2. `SceneEventRouter` 检查 `sceneId` 是否已安装。
3. 检查场景协议版本是否兼容。
4. 检查参与者身份、`eventId`、`actor + seq` 和 `sessionId`。
5. 只把合法事件交给对应活动会话。

以下情况返回“已安全忽略”，不得抛出到全局事件循环：

- 未安装 `sceneId`。
- 场景协议版本不兼容。
- 本机当前不在该 `sessionId`。
- 事件重复、乱序或字段非法。

网络接收不能自动下载、安装或执行场景包。调试日志必须限频，避免未知事件造成日志放大。

对外协议从当前 `game.event` 迁移到 `scene.event` 会修改已记录的外层消息集合，因此必须显式升级 `PROTOCOL_VERSION`，并同步网络实现、mock client、smoke test 和协议文档。迁移阶段不能静默接受未记录的第六种消息类型。

## 10. 场景包与代码安全

### 第一阶段：内置包

- 场景 manifest、代码和资源随客户端发布。
- 构建时生成或校验资源哈希。
- 注册表只接受应用内明确列出的可信场景。
- 先稳定包结构、资源解析和缺包事件语义。

### 第二阶段：可下载资源，仍不执行远程代码

- 可下载图片、音效和数据文件。
- 文件必须校验 media type、大小、路径和 SHA-256。
- 使用独立缓存目录和原子安装，失败时保留上一版本。
- manifest 不能覆盖应用文件、宠物素材或其他场景目录。

### 第三阶段：受控代码扩展

在选定并验证隔离方案前不得开放。至少需要：

- 签名、发布者身份和撤销策略。
- 明确的能力声明与用户授权。
- 无 Node、Electron IPC、任意网络和任意文件系统访问。
- CPU、内存、事件频率和资源大小限制。
- 崩溃隔离、强制终止和安全回滚。

优先评估受限声明式规则 API 或 Worker；不要在主 renderer 中对下载文本使用 `eval`、`Function` 或动态 `<script>`。

## 11. 分阶段实施

### 阶段 0：锁定契约与回归基线

交付：

- 确认 `Scene`、`Scene Package`、`Pet Core` 术语。
- 为当前 Runner、Ski Adventure 和弹射行为补齐基线测试。
- 记录现有渲染、输入、快照和协议行为。

退出条件：

- 现有三种玩法的启动、输入、退出和渲染行为有可重复验证方式。
- 未修改协议和用户行为。

### 阶段 1：引入 Scene API 和宿主适配器

交付：

- 新增 `SceneRegistry`、`SceneRuntime` 和内置 manifest 校验。
- 新增 viewport、actor、asset、render 和 event 端口。
- `renderer.js` 只负责组装端口和驱动统一运行时。
- 直接迁移到结构化 Scene API；不保留字符串输入协议或 `input(action)` 兼容适配器。

退出条件：

- 空场景可完成完整生命周期。
- 场景测试中无法直接取得可变宠物对象。
- 停止场景后不会残留输入、计时器或网络发布。

### 阶段 2：迁移 Runner

交付：

- Runner 改为通过 `SceneContext` 获取视口、宠物外观和 actor。
- 移除对宿主 `sprite` 和显示器函数的直接依赖。
- 将 `gameId` 内部映射为 `sceneId`，暂不立即修改线上外层消息。

退出条件：

- Runner 确定性测试保持通过。
- Pet Core 中没有 Runner 专有状态或规则。

### 阶段 3：迁移 Ski Adventure 和玩家生命周期

交付：

- Ski Adventure 接入 Scene API。
- 将整局 `game-over` 改为参与者级 `alive/dead/respawning`。
- 实现撞石闪烁、3 秒倒计时、左上角出生点、向下跳入和短暂无敌。
- 增加至少两名参与者的本地模拟测试。

退出条件：

- 一名玩家死亡和复活时，另一名玩家、场景 tick 和障碍均不重置。
- 重复、乱序死亡/复活事件不会使状态回退。

### 阶段 4：通过适配器接入弹射

交付：

- 新增内置 `slingshot` manifest 和场景适配器。
- 将弹射的进入、输入占用、渲染入口和退出交给 `SceneRuntime`。
- 第一小步仍可复用现有 `PetStateMachine` 和物理函数。
- 后续把弹射锚点、瞄准和发射规则逐项移到场景实现。

约束：

- `state` 仍是协议 v2 下远程弹弓视觉和动作的唯一信号，迁移期间不能增加独立弹弓坐标。
- 远端快照仍只影响远端宠物副本。

退出条件：

- 菜单进入弹射、拖动、释放和落地行为与迁移前一致。
- `renderer.js` 不再用“游戏是否活动”的特殊分支区分三种场景。

### 阶段 5：统一场景事件协议

交付：

- 定稿 `scene.event` 及版本兼容规则。
- 升级 `PROTOCOL_VERSION`。
- 未安装/不兼容场景事件安全忽略。
- 增加玩家状态快照或恢复机制。
- 同步 mock client、network smoke 和协议文档。

退出条件：

- 新旧客户端行为有明确测试和文档。
- 未安装场景不会自动安装、报错断连或改变本地宠物。

### 阶段 6：场景包存储和下载准备

交付：

- 实现场景包目录、校验、缓存、原子安装、回滚和卸载。
- UI 可展示已安装、缺失和版本不兼容状态。
- 保持远程代码执行关闭，直到独立安全设计评审通过。

退出条件：

- 损坏、超限、路径穿越和哈希不匹配的包全部拒绝。
- 高频事件和宠物快照不携带场景资源。

## 12. 测试计划

### 单元测试

- manifest ID、版本、能力、路径、大小和哈希校验。
- 注册表重复注册与版本选择。
- Scene Runtime 生命周期顺序和异常清理。
- actor 命令白名单、范围限制和本机所有者权威。
- 未知场景、错误版本、错误会话、重复和乱序事件忽略。
- 固定 tick 下 3 秒死亡倒计时和复活位置。
- 闪烁不改变碰撞、计时和网络状态。

### 集成测试

- Runner、Ski Adventure、Slingshot 使用同一启动和退出路径。
- 场景切换后旧场景不能继续接收输入或发布事件。
- 两名参与者中一人撞石，另一人继续移动和计分。
- 断线恢复时重建参与者的死亡/复活状态。
- 没有安装场景包的客户端收到事件后连接保持正常。
- 素材加载失败只降级对应场景，不污染宠物素材。

### 手工验证

涉及透明窗口、Canvas、键鼠输入、多屏映射和输入穿透时运行 `npm start`，验证：

- 三个场景的菜单入口、切换和退出。
- 弹射锚点与拖动手感。
- 滑雪死亡闪烁、3 秒等待和左上角跳落复活。
- 本机和远端宠物的显示、交互和窗口穿透。

每个实施阶段至少运行：

```sh
npm run check
npm test
npm run test:network
```

## 13. 文档同步

- 场景 API、生命周期和参与者模型：更新或替代 `docs/GAME_FRAMEWORK.md`。
- 弹射状态的职责变化：更新 `docs/STATE_MACHINE.md`。
- 外层消息、校验、路由和兼容行为：更新 `docs/NETWORK_PROTOCOL.md`。
- Pet Core、Scene Host 和包执行边界：更新 `docs/ARCHITECTURE.md`。
- 用户可见名称、安装和操作方式：更新 `README.md`。
- 新增文档应加入 `docs/README.md` 索引。

## 14. 完成定义

- 弹射、跳跃和滑雪均注册为场景并使用同一运行时。
- 场景实现不直接访问可变宠物对象、Electron IPC、Node API 或原始网络连接。
- Pet Core 不包含具体场景 ID、障碍、分数、死亡或复活规则。
- 宠物身份、素材和所有者权威在场景切换后保持稳定。
- 玩家死亡只影响对应参与者；共享场景和其他玩家继续。
- 未安装或不兼容的场景事件被安全忽略。
- 场景资源与宠物快照、场景高频事件分离。
- 下载代码在安全隔离方案完成前保持禁用。
- 自动化测试、手工 UI 验证和相关文档全部完成。

## 15. 实施前待决策

1. “弹射”是独立 `slingshot` 场景，还是默认桌面场景的一个规则模块。
2. 通用 pose API 使用枚举、参数化变换，还是由场景自绘宠物。
3. 多人场景中碰撞与死亡暂由宠物所有者权威，还是等待中心房间权威。
4. `game.event` 到 `scene.event` 是一次协议升级，还是先增加内部映射后再升级。
5. 可下载场景代码最终采用声明式 API、Worker、sandbox iframe 或签名原生内置包。
6. 场景资源是否允许覆盖宠物外观；默认建议只允许读取宠物外观，不允许场景永久修改。
