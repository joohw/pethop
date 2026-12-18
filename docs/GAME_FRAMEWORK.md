# 游戏模式框架

游戏模式与普通桌宠状态机分离。当前实现提供可联机共享场景的 Runner 和滑雪大冒险，以及稳定的会话边界；它还不是完整的房间匹配或多人结算系统。

## 分层

```text
Electron / 菜单与 IPC
        │
        ▼
SceneCoordinator（兼容别名：GameModeRuntime）
├── GameRegistry：gameId → 工厂
├── 会话：sessionId、authorityPetId、authorityEpoch、sceneTick
├── 主客户端：本机角色 + 每个远程参与者的权威模拟副本
└── 网络端口：输入、权威帧、检查点、场景事件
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
  drawRemoteAccessory(context, remote),
  sceneAvatar: SceneAvatarBinding,
  publicCamera(),
  handleInput(input, context),
  queueAuthorityInput(input, targetTick, context),
  exportSceneState(),
  applySceneState(checkpoint),
  initializeLateJoin?(),
  exportActorState(),
  applyActorState(actorState),
  receive(networkEvent),
  rules()
}
```

`drawRemoteAccessory(context, remote)` 只绘制当前场景可从姿态派生的远端配件；例如滑雪场景在本地为远端宠物补画滑雪板。配件素材、Canvas 对象和独立坐标不得进入 `pet.pose`。

`SceneCoordinator` 负责唯一活动场景、`SceneContext`、会话 ID、本地事件序号、主客户端 epoch、按 `petId` 建立权威模拟副本、普通客户端的快照时间轴以及权威帧/检查点发布。`GameModeRuntime` 目前只是它的兼容导出名；具体游戏负责规则、模拟、状态导入导出与绘制。场景必须实现 `handleInput`，运行时不接受字符串动作，也不会回退调用旧的 `input(action)`。

`default` 是特殊的常驻桌面场景：启动时不广播游戏会话，普通快照仍持续发布；弹弓也只改变桌面状态机，不产生 `session.start`。Runner、滑雪等特殊场景替换它，结束后再恢复它。已连接节点收到 Runner 或滑雪的 `session.start` 后只记录可加入会话，不切换本机场景；远端的场景 `pet.pose` 会把桌面副本标记为“游玩中”，但保持进入游戏前的桌面坐标，并通过共享游戏目录显示具体游戏名称。用户可从远端宠物右键菜单选择“一起玩”；renderer 会再次核对该宠物的 `gameId + sessionId` 与缓存的 `session.start` 一致，然后使用相同的 `gameId`、`sessionId` 和 `seed` 加入、应用已缓存的场景姿态并回复 `session.join`。如果两端几乎同时主动进入同一种游戏而产生了两个会话，节点按 `sessionId` 稳定排序并收敛到同一个会话；这只会迁移已经主动进入该游戏的客户端，不会把仍在桌面场景的客户端自动拉入。

联网共享场景中的 `pet.pose` 只承担 Presence 和通用动作提示，不是第二条位置权威流。本机加入相同会话后，远端 actor 等待首个有效 authority frame/checkpoint 再原子显示；之后 owner pose 与桌面 snapshot 分别留在 Presence 和桌面副本缓存中，不能覆盖共享场景的位置。非联网场景仍可直接使用 owner pose。

运行时传给游戏场景一个 `requestExit(reason)` 回调，Runner、滑雪等场景可在规则完成后主动退出。弹弓不经过该生命周期；它在速度衰减到停止阈值时直接由 `default` 状态机恢复桌面行为。

开发调试用的本地模拟对手默认关闭。只有在启动桌面进程前显式设置 `PETHOP_ENABLE_SIMULATED_PLAYERS=1`，Runner 和滑雪大冒险的当前主客户端才会各创建一个不进入网络封包的模拟玩家；未设置或设置为其他值时不会创建。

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
  source: 'local', // 权威副本收到网络输入时为 authority
  petId: 'pet_xxx',
  ownerId: 'user_xxx',
  pets: scenePetRegistry,
  seq: 1842
});
```

`ScenePetRegistry` 原生以 `petId` 管理参与者，并记录每只宠物当前按住的控制。瞬时 `trigger` 只记录为 `lastInput`，不会错误地保持为按下状态。具体场景决定相同输入的语义，例如 Runner 和滑雪可以为 `jump` 使用不同速度。

通用输入可选携带 `targetPetId`。普通输入省略它并继续驱动发送者自己的 actor；针对其他宠物的交互由运行时在 authority 端按 `targetPetId` 路由到目标 actor，同时在 context 中保留 `sourcePetId`。Runner 和滑雪使用 `pet-grab + start/change/stop` 表示持续到松开的场景抓取，`data.x/y` 是素材锚点的场景世界坐标，`data.anchorU/anchorV` 是该锚点在逻辑 grid 内的归一化位置。renderer 必须先通过 camera 的 `canvasToWorld()` 反投影鼠标位置，抓取全程和最终 `stop` 都使用同一个素材锚点；场景不得接收桌面相对 UV。`stop` 后 authority 必须保持最终世界锚点，直到至少一份包含该落点且已结束抓取的 authority frame 或 checkpoint 发布完成，之后才恢复场景物理，避免首个确认帧已经偏离释放点。

未来成长系统不会把属性散落到各个场景注册表中。账号系统接入后，场景在创建或加入会话时获得宠物顶级成长状态的冻结只读快照，以及由版本化纯函数生成的派生值；结算通过账号服务提交，场景不能直接修改技能点、体重或生命周期统计。完整契约见 [PET_PROGRESSION.md](PET_PROGRESSION.md)。

## Runner 当前规则

- 托盘或宠物右键菜单启动。
- 鼠标左键触发一次完整跳跃；空格或向上键按下起跳，提前松开会削短上升速度，向下键或 S 按住下蹲，松开恢复奔跑。玩家无输入时以 300 DIP/s 向右移动，按住 A/左方向键减速到 80 DIP/s，按住 D/右方向键加速到 560 DIP/s；同时按住或全部松开时恢复 300 DIP/s。左右键只调节向右速度，最低速度始终为正，不会让角色向左移动或切换为左向帧。
- Escape 或菜单退出。
- 初次进入 Runner 时，本机角色的视觉中心与 Camera 视口水平中心重合；多人角色仍按 actor lane 左右错开 14 DIP，避免完全重叠。第一次跳跃从 `ready` 进入 `playing`。
- 中途加入已运行的 Runner 会话时，缓存 checkpoint 可能还不包含新加入者 actor。运行时会在恢复共享世界和现有 actors 后调用可选的 `initializeLateJoin()`；Runner 在本机和主客户端权威副本两侧都按“最前方存活玩家后方 140 DIP”设置新角色世界位置，Camera 随即从该角色中心派生，保证首次画面和随后权威帧均居中且一致。
- 进入场景时角色公开表现固定为 `runner-run + run + right`；宠物包缺少 `run-right` 时由 V5 动画解析器自动回退到 `walk-right`，不继承进入游戏前的桌面朝向。
- 开始游戏和每次复活后的 3 秒为无敌时间，期间障碍碰撞无效并以闪烁提示。
- 碰撞后播放 `hit` 动画并翻转坠落。只要同场景还有其他存活玩家，复活点就始终位于当前最前方存活玩家后方 140 DIP，不受双方距离或阵亡者原位置影响；候选玩家只来自当前参与者集合，离队者的旧权威缓存不会参与计算。Camera 在受击后的第一阶段沿撞击瞬间的水平速度线性减速到停止，第二阶段以首尾速度为零的 smoothstep 移动到复活点，复活完成后重新由角色中心派生；没有其他存活玩家时复活到碰撞位置后方 64 DIP，场景和障碍始终继续运行。
- 关卡包含地面仙人掌、岩石和需要下蹲躲避的空中飞行障碍；空中障碍有不同高度，其中低空会站立碰撞、下蹲通过。
- 背景使用低速视差云层与山丘，起跳、落地和撞击会产生本机粒子、短暂震动和飘字反馈；这些表现不进入共享检查点。
- 正常游玩时 Camera 的水平世界坐标始终由本机角色中心减去半个视口宽度得到，因此加速、减速、跳跃、下蹲和抓取都保持角色水平居中。受击恢复期间临时使用同步的减速与复活过渡轨迹，完成后立即恢复角色中心派生；Camera 不持有持续运行的独立固定速度轨道。
- 跳跃只把垂直速度设为 -840 DIP/s，不清除左右按键保持状态，也不覆盖当前水平速度；提前松开会把上升速度削到约 -360 DIP/s。起跳支持约 0.08 秒 coyote time，落地前约 0.10 秒的跳跃输入会被缓冲到落地瞬间。
- 基础重力为 2200 DIP/s²，接近跳跃顶点时降到 1450 DIP/s²，下坠时升到 2500 DIP/s²。
- Runner 规则版本 15 把世界按 720 DIP 划分为 chunk。每个 chunk 的障碍只由 `session seed + chunkIndex + worldGeneratorVersion` 决定，不读取玩家位置、相机、随机游标或此前生成历史；正常状态的 Camera 直接跟随本机 actor 的世界中心，受击时使用同步的刹停与复活轨迹。角色重力、始终为正的左右调速、由绝对世界速度派生的朝向和矩形碰撞仍采用固定 120 Hz 步进，落地会有短暂压缩反馈。
- Runner 使用固定地面高度的无限横向世界。角色持有真实世界 `x/y`，各客户端只缓存本地 Camera 周围的确定性 chunk；走到相同世界坐标时必定重建相同障碍。Canvas Camera 只由本机 actor 的世界中心和当前视口宽度投影；显示器尺寸只决定可见范围和本机屏幕中心，不参与世界生成或联网世界坐标。

确定性 chunk 使静态关卡可以按任意世界坐标直接查询；固定步进则使相同输入 tick 与初始角色状态可以复现动态结果。主客户端以 120 Hz 推进每个参与者的权威 Runner 副本，并按加入顺序分配左右交错的水平跑道序号，避免无互撞的玩家完全重叠；跑道序号、世界速度、方向和左右按键保持状态随 actor state 同步。主客户端约每 50 ms 发布 actor 权威帧、每秒发布完整 checkpoint；`SceneMultiplayerPlayback` 根据权威 tick 间距与实际到包抖动，把展示延迟在 80–180 ms 内自适应调整。底层时间轴只在相邻已知 tick 之间插值连续值，离散动作到目标 tick 再切换，超过 320 DIP 的传送或重生保持旧状态直到目标 tick 再吸附。它不创建场景副本、不运行远程重力/地面/障碍碰撞，也不向最后一帧之后外推。`SceneActorPresentation` 让 Camera 与本机人物消费同一个插值 actor，因此不会因两套时钟发生抖动。发布时同时推进本机 `latestSceneTick`，中继随后回显的同 tick 或旧 tick 不会再次覆盖刚刚本地应用的 actor 坐标。Runner checkpoint 不再重复保存可由种子重建的静态障碍和随机游标。服务器只选举主客户端、校验 epoch/tick、转发与缓存，不加载 Runner 实现。

Runner 的 `playerState`、`scenePose` 与连续物理字段一起进入快照时间轴；动作标签作为离散值保持到新样本的权威 tick 再切换，图片帧则继续由宠物包的本地动画时钟播放。因此客户端同步动作事实而不传动画帧序号或云端播放时间。

## 滑雪大冒险当前规则

- 游戏 ID 为 `ski-adventure`，从托盘或宠物右键菜单启动。
- 宠物自动向前滑行；地形以固定下坡为基准，再由会话种子叠加连续雪坡和确定性跳台节奏。
- 背景使用两层低速视差山峰，并按种子生成洞穴、桥梁和屋顶场景段；松树是无碰撞装饰，岩石和冰裂缝需要跳跃躲避，雪堆会绊倒并短暂失控。障碍按所在坡面角度贴地绘制，并通过本地 variant 呈现冰块、圆石、木桩、宽裂缝和双雪堆等外观差异。
- 雪坡基准位于屏幕高度的 25%，使 40% 下坡的右端仍保持可见。
- 地形规则版本 4 使用真正的世界坐标：雪坡高度只由 `seed + worldX` 决定，并在长波雪坡上叠加确定性跳台节奏；相机移动不会改变已经生成的世界点高度。
- 场景进入后立即开始滑行并累计距离，不等待第一次跳跃。鼠标左键、空格或向上键只触发普通跳跃；A/左方向键控制后翻，D/右方向键控制前翻，松键停止主动旋转。起跳支持约 0.10 秒 coyote time，落地前约 0.12 秒的跳跃输入会被缓冲到落地瞬间；Escape 退出。
- 使用固定 120 Hz 步进；基础速度为 560 DIP/s，并按共享地形坡度在 440–760 DIP/s 内平滑变化。
- 跳跃初速度为 -760 DIP/s，当前坡面越向下最多额外获得 180 DIP/s 的起跳弹出；上升、顶点和下坠分别使用 1420、1120、1680 DIP/s² 的分段重力。
- 角色重力、速度推进和坡面障碍碰撞由 Planck 适配层驱动；角色继续在世界空间中积分，落地前会有短距离吸附到坡面的手感修正，并按落地速度产生短暂压缩反馈。
- 分数由滑行距离、存活时间、空中特技和落地连击计算；特技分只影响本机玩家，不改变共享场景距离或障碍推进。
- 空中长按旋转完整一圈并贴合坡面落地会获得更高分数；安全落地角度容错约 0.92 rad，完美落地容错约 0.32 rad，偏差过大时摔倒翻滚。完美落地会触发本机速度感脉冲、雪粉和飘字，但不写入共享检查点。左右方向键不改变滑雪角色的世界轨迹。
- 撞到岩石或冰裂缝后世界模拟继续推进；宠物持续可见并翻转坠落 1.15 秒，再从当前相机左上区域受重力掉落复活。
- 复活开始后的 3 秒为无敌时间，期间障碍碰撞无效，并以角色闪烁提示保护状态。
- 雪坡是种子与世界坐标的纯函数，障碍间距由种子随机序列生成，因此可重复模拟。角色持有真实 `x/y`，Canvas camera 以角色前方锚点跟随水平位置、以脚下坡面跟随垂直位置；地形、障碍和反馈粒子不做手工滚屏投影。
- 当前不实现雪崩追逐。雪崩会让每个玩家出现独立压力结算，容易破坏同一服务器共享世界进度的联机一致性。

进入同一会话的客户端共享 `sessionId`、种子、滑雪规则版本 6、坡度变速后的世界速度、地形、场景段、障碍、随机数推进状态和 `sceneTick`。主客户端持有每个玩家独立的滑雪角色模拟并发布 actor transform；普通客户端与 Runner 共用引擎级快照时间轴，延迟插值本机角色、其他角色和 Camera，不在接收端重复运行滑雪重力、坡面或障碍碰撞。`pet.pose` 仍用于向未加入者展示“游玩中”和通用姿态，但同一共享会话中的位置会被权威 actor transform 接管。该模型是可信房间的主客户端权威，不是防作弊的服务器权威。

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
    phase: 'trigger',
    clientSeq: 18,
    targetTick: 842,
    authorityPetId: 'pet_host',
    authorityEpoch: 3
  }
}
```

`PetNetworkManager` 为它补充 `eventId`、参与者身份和发送时间，再编码为 `game.event`。未来改用中心 WebSocket、HTTP 控制面或 WebRTC DataChannel 时，`SceneCoordinator` 只需替换 `publish/receive` 适配器。

共享游戏使用四类权威事件：

- `authority.frame`：主客户端约 20 Hz 发布所有 actor 的状态、公开姿态和 `ackClientSeq`。
- actor 公开姿态同时携带场景 collider；展示层把它装配为 Actor2D 下独立的 CollisionShape2D，Sprite 与 collider 作为兄弟节点共同继承 Actor 的平移、旋转与非等比缩放，不复用桌面宠物 collider。
- `checkpoint`：主客户端每秒发布完整共享世界和所有 actor 状态，用于迟加入和重连。
- `scene.event`：主客户端发布命中、死亡或未来的场景破坏等离散事实。
- `authority.change`：只允许中继生成；递增 `authorityEpoch` 并指定新的 `authorityPetId`。

中继保存最新 checkpoint 和其后的有限事件尾部。主客户端退出时，中继清空旧 epoch 的恢复缓存、选出仍在线的下一位参与者，并进入“等待 checkpoint”状态；新主客户端必须先提交新 epoch 的 checkpoint，之后权威帧才会被接受。客户端和中继都拒绝旧 epoch、非当前主客户端、倒退 tick 或乱序 actor 事件。没有 `state` 兼容分支。

## 可选场景 SDK 钩子

物理不是场景必须声明的能力，也没有统一的引擎配置或角色属性 schema。场景可以在构造函数中创建任意引擎，并在自己的 `update()`、输入处理或其他方法中直接调用。只有需要接收组合层角色集合的场景，才选择实现 SDK 风格的可选钩子：

```js
class MyScene {
  constructor() {
    this.physics = createAnyPhysicsEngine();
  }

  update(dt) {
    this.physics.step(dt);
  }

  // 可选；不实现就表示场景不需要组合层协助处理角色互撞。
  resolveActorCollisions({ localEntity, candidates, velocityOverride }) {
    return this.physics.resolve(localEntity, candidates, velocityOverride);
  }
}
```

- `SceneCoordinator.resolveActorCollisions()` 只检查当前场景是否实现同名方法；不存在时返回空接触集合。
- 运行时不注册、持有或识别物理引擎，不定义 `solid`、碰撞组、掩码等通用物理字段，也不假设场景使用 Planck 或 Canvas physics。
- 筛选候选角色、角色特性、碰撞层和求解方式都属于场景实现。需要这些概念的场景自行定义，不需要的场景不承担配置成本。
- 默认桌面场景实现可选互撞钩子并调用 Canvas physics。Runner 与滑雪不实现该钩子；它们继续在自己的更新代码中直接调用 Planck 适配器处理地面、坡面和障碍物，因此玩家之间不会互撞。
- renderer 只把当前角色和候选集合交给运行时，不包含场景 ID 或物理引擎分支。未来 SDK 可以按同样方式增加其他可选场景钩子，而不把它们变成所有场景的声明负担。

## 场景姿态与基础姿态

Runner、滑雪等游戏不再手写 `publicPose()`。它们通过 `SceneAvatarBinding` 声明本地
角色实体、场景状态到一级动作的映射，以及玩法特有的速度、旋转、透明度或碰撞体读取器。
公共绑定自动从实体左上角坐标和尺寸计算中心点，并生成统一的公开表现：

```js
{
  scenePose: 'ski-jump-rise',
  basePose: 'jump',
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
  },
  collider: {
    radiusX,
    radiusY,
    offsetX,
    offsetY
  }
}
```

- `scenePose` 保留具体玩法语义，只要求对应场景理解。
- `basePose` 是所有客户端都能解释的通用回退。
- `transform` 是角色位置、速度和绘制变换，不携带场景资源。场景内部的 `width/height`
  使用 DIP 描述本机角色绘制尺寸；同一客户端渲染远程角色时复用当前场景的这组尺寸，
  不把它们写入 `pet.pose`。
- `collider` 是 CollisionShape2D 使用的本地椭圆或多边形 shape 描述。开发模式的跨场景 overlay
  用它绘制角色碰撞范围；动画帧可切换该内容，但 Sprite 不持有运行时物理 shape。该对象不进入 `pet.pose`，缺省时按 `width/height` 推导。
- 宠物 profile 的 `grid/anchor` 作为 sprite 原生几何进入同一个开发 overlay；场景不复制网格参数，也不把它们写入 `pet.pose`。
- `SceneCoordinator.publicPose()` 统一读取 `sceneAvatar` 并补充 `sceneId` 和 `sessionId`；只有特殊的常驻桌面适配器保留 `publicPose()` 兼容入口。场景可通过 `publicCamera()` 让 Canvas engine 观察任意世界区域。
- renderer 是唯一的 `pet.pose` 发布出口，负责调用当前场景坐标系统、节流和发送；具体游戏不接触网络消息或手工组装协议对象。
- 场景姿态只有一个位置入口：渲染器调用当前场景的 `SceneCoordinateSystem`，把角色编码为场景原生 `transform`。Runner 与滑雪都直接使用世界坐标，camera 不进入网络坐标；`pet.pose` 不夹带默认桌面场景坐标。
- renderer 还提供共享场景的屏外玩家指示层。只有同一 `sceneId + sessionId` 且角色从当前 camera 左侧或右侧完整离开世界边界时才显示；单纯上下越界不显示。头像固定在对应水平边缘内缩 48 DIP 的安全区，纵向位置按角色方向投影并限制在安全区内，保证 22 DIP 半径头像及描边不会被 Canvas 裁剪，距离由本机和远端角色的场景世界坐标计算。该表现不产生新消息、不修改远端 transform，也不进入 checkpoint。

因此同一滑雪会话的玩家按场景 viewport 看到一致的角色坐标；未进入滑雪场景的连接用户只在宠物原桌面位置看到“游玩中”，不会看到场景内的跳跃、翻转、阵亡、复活或位置变化。

远程角色的位置推进属于 renderer 的跨场景公共更新，不依赖 `default` 场景的物理 tick。客户端进入相同 `sceneId + sessionId` 时，远程副本使用场景 `transform`；退出或会话结束时恢复接收端缓存的最后一份普通桌面快照。同一场景坐标系内的后续姿态再做短插值，避免网络抖动。`RemotePetPresentationSystem.visiblePets()` 在组合层先产生唯一的当前场景角色集合，绘制、屏外头像、鼠标命中、场景碰撞和调试层只能消费该集合。小游戏中只包含与当前 `sceneId + sessionId` 完全一致的副本；默认桌面、其他小游戏以及同一游戏的其他会话角色根本不会进入当前场景的渲染或交互管线。

## 一级动画解析

pethop 宠物包 v4 使用目录式独立帧，并让每帧绑定归一化 ellipse 或凸 polygon；`states` 只组织一级动画和转换图。旧 v3 atlas 包在加载时生成默认状态图：

```json
{
  "formatVersion": 4,
  "states": {
    "idle": {
      "animation": { "frames": [{ "image": "./states/idle/000.webp", "collider": { "type": "ellipse", "radiusX": 0.34, "radiusY": 0.41, "offsetX": 0, "offsetY": 0.04 } }], "fps": 4, "playback": "loop" },
      "transitions": ["move-right", "move-left"]
    },
    "move-right": {
      "animation": { "frames": [{ "image": "./states/move-right/000.webp", "collider": { "type": "ellipse", "radiusX": 0.38, "radiusY": 0.36, "offsetX": 0, "offsetY": 0.08 } }], "fps": 10, "playback": "loop" },
      "transitions": ["idle", "move-left"]
    },
    "move-left": {
      "animation": { "frames": [{ "image": "./states/move-left/000.webp", "collider": { "type": "polygon", "points": [{ "x": -0.3, "y": -0.4 }, { "x": 0.3, "y": -0.4 }, { "x": 0.35, "y": 0.4 }, { "x": -0.35, "y": 0.4 }] } }], "fps": 10, "playback": "loop" },
      "transitions": ["idle", "move-right"]
    }
  }
}
```

场景仍只输出 `scenePose`、固定 `basePose`、Transform 和本地 collider，不获得图片路径。渲染器按以下顺序解析：

```text
basePose 对应规范一级动作
→ direction 选择包内方向素材
→ 缺少 run 时使用 walk
→ idle
```

场景公开的一级动作固定为 `idle / walk / run / jump / hit / dizzy / sleep / interact`，方向由 Transform 独立携带。Runner 和滑雪在地面发布 `run`，腾空发布 `jump`。`walk-right/left`、`run-right/left` 只属于宠物包内部资源索引，不是公开状态；旧 v3/v4 的 `move-*` 在资源载入时一次性转换。飞行、落地、瞄准和抓墙仍不是新的跨场景资源；场景只发布 `scenePose + basePose + transform`，不会携带宠物图片或 Canvas 对象。

## 多人扩展阶段

### 当前阶段：可信局域网按需加入

- 任一客户端可发送 `session.start`，包含种子、规则版本和模式；服务器按 `gameId` 分别只接受一个活动会话，因此 Runner 与滑雪可并存，但同一服务器不会出现两个 Runner 进度。
- 已连接的远端只缓存 Runner 或滑雪的活动会话，不自动显示或切换场景。
- 未进入相同会话时，远端 `pet.pose` 只更新场景姿态缓存；若已有普通桌面快照，接收端可在该历史位置显示独立的“游玩中”状态。
- 远端用户主动进入同一种联机游戏后加入服务器现有会话并发送 `session.join`；当前会话结束前不会创建同 `gameId` 的第二个进度。
- 服务器缓存当前活动会话和创建者客户端发布的最新场景检查点；游戏开始后才连接的客户端会在握手后收到缓存的 `session.start`、场景检查点和带一次性素材的最新宠物姿态。并发 `session.start` 由服务器先到先得，冲突发送方会收到已有会话并迁移过去。
- 创建者客户端每 200 ms 发布共享世界检查点；服务器将其作为不透明事件转发和缓存，不解析 `sceneTick`、障碍、分数或动作。加入者先恢复最新检查点，再继续本地固定步进。
- 任一参与者的首个结构化输入都会启动本地场景推进；后续客户端检查点保证迟加入者不会从 tick 0 重新开始。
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

### 阶段三：可插拔竞技中间件

房间服务器继续维持通用事件转发职责。需要可信胜负、奖励、排行榜或风控的玩法，在房间通信链路之外接入专门中间件，由中间件负责：

- 验证成员、房间密码和宠物归属。
- 分配 `sessionId`、随机种子和开始 tick。
- 排序输入并拒绝超前、过晚或过频事件。
- 发送权威分数、命中和结束结果。
- 支持断线恢复、观战和回放。

中间件可以消费和产生领域事件，但不得把具体游戏编码、模拟循环或反作弊规则重新塞进 `PetRelayServer`。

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
