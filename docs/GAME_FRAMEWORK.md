# 游戏模式框架

游戏模式与普通桌宠状态机分离。当前实现提供可联机共享场景的 Runner 和滑雪大冒险，以及稳定的会话边界；它还不是完整的房间匹配或多人结算系统。

## 分层

```text
Electron / 菜单与 IPC
        │
        ▼
GameModeRuntime
├── GameRegistry：gameId → 工厂
├── 会话：sessionId、角色、事件序号
└── 网络端口：publish(event) / receive(event)
        │
        ▼
具体游戏 RunnerGame
├── 整局状态：ready / playing
├── 角色状态：run / jump-rise / jump-fall / land / hit
├── 固定 120 Hz 逻辑步进
└── 确定性随机障碍
```

普通桌宠由常驻的 `default` 场景承载，场景内部使用 `PetStateMachine` 控制拖拽、弹弓、碰撞、落地和漫游。弹弓是用户显式启动的桌面功能，不注册游戏场景或会话。进入 Runner、滑雪等其他场景后，运行时把 `update/draw/input` 交给它；退出后重新进入 `default`。不要把 `runner-*` 添加进桌宠的 `State`。

`default` 在宠物步行或飞行接触左右屏幕边缘时进入 `wall-cling-left/right`。两种状态共用 `wall-cling` 基础图片，以 `direction` 镜像；短暂停留后，地面宠物转身离开，空中宠物则向屏幕内侧脱离并继续下落。

## 注册新游戏

游戏 ID 是协议兼容面，必须使用稳定的小写短横线名称：

```js
const registry = new GameRegistry();

registry.register('default', (options) => new DefaultDesktopScene(options));
registry.register('runner', (options) => new RunnerGame(options));
registry.register('ski-adventure', (options) => new SkiAdventureGame(options));
registry.register('catch-ball', (options) => new CatchBallGame(options));
```

具体游戏实现以下可选接口：

```js
{
  start(),
  stop(reason),
  update(dt),
  draw(context),
  handleInput(input, context),
  receive(networkEvent),
  rules()
}
```

运行时负责模式切换、会话 ID、本地事件序号、远端参与者序号和 `petId` 输入路由；具体游戏负责规则、模拟与绘制。场景必须实现 `handleInput`，运行时不接受字符串动作，也不会回退调用旧的 `input(action)`。

`default` 是特殊的常驻桌面场景：启动时不广播游戏会话，普通快照仍持续发布；弹弓也只改变桌面状态机，不产生 `session.start`。Runner、滑雪等特殊场景替换它，结束后再恢复它。已连接节点收到 Runner 或滑雪的 `session.start` 后只记录可加入会话，不切换本机场景；远端的场景 `pet.pose` 会把桌面副本标记为“游玩中”，但保持进入游戏前的桌面坐标，并通过共享游戏目录显示具体游戏名称。用户可从远端宠物右键菜单选择“一起玩”；renderer 会再次核对该宠物的 `gameId + sessionId` 与缓存的 `session.start` 一致，然后使用相同的 `gameId`、`sessionId` 和 `seed` 加入、应用已缓存的场景姿态并回复 `session.join`。如果两端几乎同时主动进入同一种游戏而产生了两个会话，节点按 `sessionId` 稳定排序并收敛到同一个会话；这只会迁移已经主动进入该游戏的客户端，不会把仍在桌面场景的客户端自动拉入。

运行时传给游戏场景一个 `requestExit(reason)` 回调，Runner、滑雪等场景可在规则完成后主动退出。弹弓不经过该生命周期；它在速度衰减到停止阈值时直接由 `default` 状态机恢复桌面行为。

## 通用场景输入

本地键盘、鼠标、手柄和远程输入统一转换为：

```js
{
  control: 'move-left',
  phase: 'start',
  value: 1,
  data: {
    device: 'keyboard'
  }
}
```

字段规则：

- `control` 是场景稳定控制名，例如 `jump`、`move-left`、`interact` 或 `aim`。
- `phase` 为 `trigger`、`start`、`stop` 或 `change`。
- `trigger` 表示跳跃等瞬时动作。
- `start/stop` 表示按住型动作的开始与结束，不依赖操作系统按键重复。
- `change` 配合 `value` 表示摇杆、扳机或指针轴。
- 可选 `data` 是不超过 4 KB 的场景专属对象。

场景接收：

```js
handleInput(input, {
  source: 'local', // 或 remote
  petId: 'pet_xxx',
  ownerId: 'user_xxx',
  pets: scenePetRegistry,
  seq: 1842
});
```

`ScenePetRegistry` 原生以 `petId` 管理参与者，并记录每只宠物当前按住的控制。瞬时 `trigger` 只记录为 `lastInput`，不会错误地保持为按下状态。具体场景决定相同输入的语义，例如 Runner 和滑雪可以为 `jump` 使用不同速度。

未来成长系统不会把属性散落到各个场景注册表中。账号系统接入后，场景在创建或加入会话时获得宠物顶级成长状态的冻结只读快照，以及由版本化纯函数生成的派生值；结算通过账号服务提交，场景不能直接修改技能点、体重或生命周期统计。完整契约见 [PET_PROGRESSION.md](PET_PROGRESSION.md)。

## Runner 当前规则

- 托盘或宠物右键菜单启动。
- 鼠标左键、空格或向上键跳跃。
- Escape 或菜单退出。
- 第一次跳跃从 `ready` 进入 `playing`。
- 开始游戏和每次复活后的 3 秒为无敌时间，期间障碍碰撞无效并以闪烁提示。
- 碰撞后播放 `hit` 动画并翻转坠落 1.15 秒，随后回到起点复活；场景和障碍继续运行。
- 速度从 300 DIP/s 随时间增加，最高 720 DIP/s。
- 重力为 2200 DIP/s²，跳跃初速度为 -820 DIP/s。
- 障碍生成使用会话种子，模拟采用固定 120 Hz 步进。

固定步进和种子使相同规则、输入 tick 与初始条件可以复现相同关卡，为联机和回放提供基础。服务器用无 Canvas 的游戏实例推进共享世界，并在存在活动场景时每 50 ms 发布带单调 `sceneTick` 的场景检查点；最后一个场景结束后停止该定时器。客户端用检查点恢复或校正共享进度。输入事件仍未携带逻辑 tick，因此这不是严格锁步联机。

## 滑雪大冒险当前规则

- 游戏 ID 为 `ski-adventure`，从托盘或宠物右键菜单启动。
- 宠物自动向前滑行；地形以固定 40% 的左高右低下坡为基准，再由会话种子叠加连续雪坡。
- 背景使用两层低速视差山峰；松树是无碰撞装饰，只有岩石需要跳跃躲避。
- 雪坡基准位于屏幕高度的 25%，使 40% 下坡的右端仍保持可见。
- 鼠标左键、空格或向上键跳跃；按住左右方向键或 A/D 可在屏幕左半区域内持续移动，松开立即停止；Escape 退出。
- 第一次跳跃开始游戏，碰撞后再次跳跃以相同种子重开。
- 使用固定 120 Hz 步进；开局即以最高速度 760 DIP/s 滑行，全程不再渐进加速。
- 重力为 1900 DIP/s²，跳跃初速度为 -690 DIP/s。
- 分数由滑行距离和存活时间计算。
- 撞到岩石后场景保持最高速度继续滚动；宠物持续可见并翻转坠落 1.15 秒，再从屏幕左上角受重力掉落复活。
- 复活开始后的 3 秒为无敌时间，期间岩石碰撞无效，并以角色闪烁提示保护状态。
- 雪坡是种子与世界坐标的纯函数，障碍间距由种子随机序列生成，因此可重复模拟。

进入同一会话的客户端共享 `sessionId`、种子、地形、障碍、随机数推进状态和 `sceneTick`；各客户端仍只模拟自己的宠物，并通过 `pet.pose` 展示其他参与者。服务器权威检查点负责场景进度，客户端在检查点之间继续固定步进模拟并由后续检查点纠偏。当前输入尚未携带逻辑 tick，因此这属于可信局域网场景同步，不是严格锁步；角色碰撞和动画仍由各宠物所有者模拟。

## 联网事件

运行时发布与传输无关的内部事件：

```js
{
  gameId: 'runner',
  sessionId: '...',
  seq: 2,
  kind: 'input',
  payload: {
    control: 'jump',
    phase: 'trigger'
  }
}
```

`PetNetworkManager` 为它补充 `eventId`、参与者身份和发送时间，再编码为 `game.event`。未来改用中心 WebSocket、HTTP 控制面或 WebRTC DataChannel 时，`GameModeRuntime` 只需替换 `publish/receive` 适配器。

服务器还会发布 `kind: "state"`、`payload.scope: "scene"`、`payload.authority: "server"` 的场景检查点。Runner 检查点包含 `sceneTick`、时间、速度、障碍、生成间距和随机数状态；滑雪检查点包含 `sceneTick`、时间、距离、地形推进位置、障碍和随机数状态。检查点只恢复共享世界，不覆盖客户端自己的宠物物理状态。

## 场景姿态与基础姿态

场景通过 `publicPose()` 输出角色的公开表现：

```js
{
  scenePose: 'ski-jump-rise',
  basePose: 'move-up',
  transform: {
    x,
    y,
    vx,
    vy,
    rotation,
    direction,
    width,
    height,
    opacity
  }
}
```

- `scenePose` 保留具体玩法语义，只要求对应场景理解。
- `basePose` 是所有客户端都能解释的通用回退。
- `transform` 是角色位置、速度和绘制变换，不携带场景资源。场景内部的 `width/height`
  使用 DIP 描述本机角色绘制尺寸；同一客户端渲染远程角色时复用当前场景的这组尺寸，
  不把它们写入 `pet.pose`。
- `GameModeRuntime.publicPose()` 自动补充 `sceneId` 和 `sessionId`。
- 渲染器同时发布两套归一化位置：`space` 在进入游戏时冻结，用于未进入相同场景时的桌面“游玩中”状态；`sceneSpace` 直接相对于场景 viewport，并随相同 `sceneId + sessionId` 中的角色移动。

因此同一滑雪会话的玩家按场景 viewport 看到一致的角色坐标；未进入滑雪场景的连接用户只在宠物原桌面位置看到“游玩中”，不会看到场景内的跳跃、翻转、阵亡、复活或位置变化。

远程角色的位置推进属于 renderer 的跨场景公共更新，不依赖 `default` 场景的物理 tick。客户端进入相同 `sceneId + sessionId` 时，远程副本立即从桌面展示切换到 `sceneSpace`；退出或会话结束时立即切回冻结的桌面 `space`。同一展示空间内的后续姿态再做短插值，避免网络抖动。

## 一级动画解析

pethop 宠物包 v3 使用固定 8×9 atlas：

```json
{
  "formatVersion": 3,
  "animations": {
    "idle": { "row": 0, "frames": [0, 1, 2, 3], "fps": 4, "playback": "loop" },
    "move-right": { "row": 1, "frames": [0, 1, 2, 3, 4, 5, 6, 7], "fps": 10, "playback": "loop" },
    "move-left": { "source": "move-right", "flipX": true }
  }
}
```

场景仍只输出 `scenePose`、固定 `basePose` 和 Transform，不获得图片路径。渲染器按以下顺序解析：

```text
basePose 对应一级动画
→ v3 回退规则
→ idle
```

一级动画白名单是 `idle / move-right / move-left / move-up / move-down / hit / dizzy / sleep / interact`。飞行、落地、瞄准和抓墙不是素材状态；它们选择一级动画并通过 Transform 表达。弹弓是 `default` 的派生视觉，雪板、山峰和障碍是游戏场景资源；这些都不进入宠物 atlas。

## 多人扩展阶段

### 当前阶段：可信局域网按需加入

- 任一客户端可发送 `session.start`，包含种子、规则版本和模式；服务器按 `gameId` 分别只接受一个活动会话，因此 Runner 与滑雪可并存，但同一服务器不会出现两个 Runner 进度。
- 已连接的远端只缓存 Runner 或滑雪的活动会话，不自动显示或切换场景。
- 未进入相同会话时，远端 `pet.pose` 更新场景姿态缓存，并在冻结的桌面坐标显示独立的“游玩中”状态。
- 远端用户主动进入同一种联机游戏后加入服务器现有会话并发送 `session.join`；当前会话结束前不会创建同 `gameId` 的第二个进度。
- 服务器缓存当前活动会话和最新权威场景检查点；游戏开始后才连接的客户端会在握手后收到缓存的 `session.start`、场景检查点和带一次性素材的最新宠物姿态。并发 `session.start` 由服务器先到先得，冲突发送方会收到已有会话并迁移过去。
- 服务器每 50 ms 推进并发布共享世界检查点；所有客户端场景检查点都会被拒绝。加入者先恢复最新检查点，再继续本地固定步进。
- 任一参与者的首个结构化输入都会启动共享场景推进；后续检查点保证迟加入者不会从 tick 0 重新开始。
- `pet.pose` 根据位置、动画和 Transform 变化最快每约 50 ms 发布，无变化时只保留周期关键帧。
- 每个参与者退出时只移除自己；最后一个参与者退出或断线后，服务器才结束会话。弹弓不自动加入；邀请确认仍留给未来房间层。

### 阶段二：输入同步

为 `input` 增加：

```js
{
  control: 'jump',
  phase: 'trigger',
  tick: 1842,
  inputId: 91
}
```

所有客户端使用相同种子、规则版本、固定 tick 和开始时间。短暂延迟可通过输入缓冲处理；不要用客户端墙钟决定碰撞或胜负。

### 阶段三：权威房间

中心房间服务负责：

- 验证成员、房间密码和宠物归属。
- 分配 `sessionId`、随机种子和开始 tick。
- 排序输入并拒绝超前、过晚或过频事件。
- 发送权威分数、命中和结束结果。
- 支持断线恢复、观战和回放。

领域事件保持不依赖 WebSocket：

```text
GameSessionStarted
PlayerJoined
PlayerInputAccepted
PlayerHit
ScoreChanged
GameSessionFinished
```

传输适配器只负责把这些事件编码为 JSON、二进制或其他协议。

## 稳定性要求

- 每个游戏有独立 `gameId` 和规则版本。
- 每局有不可复用的 `sessionId`。
- 每个参与者的 `seq` 单调增加。
- 网络层用 `eventId` 去环路，游戏层用参与者 `seq` 去乱序。
- 所有模拟使用有上限的固定步进累计器，避免窗口卡顿后无限追帧。
- 随机数必须来自会话种子，不在游戏规则中直接调用 `Math.random()`。
- 渲染与模拟分离；画面帧率变化不能改变规则结果。
- Runner 和滑雪收到远程 `session.start` 时只记录会话；本机主动进入同一种游戏时才共享会话与种子。弹弓始终由本机显式启动，但保持在 `default`。
- 新事件载荷必须有大小、类型和频率限制。

## 测试

`test/game-runtime.test.js` 覆盖：

- 游戏注册表隔离。
- 会话事件序号。
- 远端重复和乱序拒绝。
- Runner 相同种子与输入的确定性。
- 滑雪大冒险的地形以及相同种子与输入的确定性。
- 种子随机序列可复现。

`scripts/network-smoke.js` 验证两个 P2P 管理器能够转发 `game.event`。
