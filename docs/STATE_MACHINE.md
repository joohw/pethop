# 宠物有限状态机

本文描述 `src/pet-state-model.js` 中的状态定义、能力模型，以及 `src/renderer.js` 中当前实际运行的 `PetStateMachine`。状态值同时进入网络快照，因此英文值是协议的一部分，不应仅为修改 UI 文案而改变。

## 数据与执行

状态机记录：

| 字段 | 含义 |
| --- | --- |
| `state` | 当前状态；启动值为 `idle` |
| `previous` | 上一个状态 |
| `age` | 当前状态持续秒数 |
| `reason` | 最近一次转换原因，仅本地调试使用 |
| `transitionCount` | 实际状态变化次数 |

`transition(next, reason)` 会拒绝未知状态、忽略同状态转换，并重置 `age`。pethop v4 会先把源和目标运行时状态映射到九个一级宠物状态，再按当前宠物包的 `states[*].transitions` 检查转换边；映射到同一一级状态的内部转换始终允许。旧 v3 包加载后使用允许全部已有一级状态互转的兼容图。

### 状态图与能力模型

运行时转换拓扑是有环图，例如 `idle → walk → airborne → landing → idle`；状态同时按 `grounded / dragging / slingshot / locked` 分支分类。分类不是另一套网络状态，而是为状态继承一致的输入与表现规则。`src/pet-state-model.js` 是状态名、标签、分组和以下能力的唯一来源：

| 能力 | 含义 |
| --- | --- |
| `hoverPose` | 允许鼠标悬停把本机表现覆盖为 `interact` |
| `pauseOnHover` | 悬停表现生效时暂停状态计时与桌面物理 |
| `pointerAction` | 左键按下可开始的操作；当前为 `drag`、`aim` 或 `null` |
| `dragPose` | 已进入自由拖拽后继续使用 `interact` 表现 |

指针命中、输入权限、表现覆盖和物理暂停彼此独立。命中测试仍允许打开菜单，但只有 `pointerAction` 非空的状态才能开始拖拽或瞄准；`hoverPose` 为假时，悬停不得改变动画；`pauseOnHover` 为假时，悬停不得阻断固定步长物理。

| 状态分组 | `hoverPose` | `pauseOnHover` | `pointerAction` | `dragPose` |
| --- | --- | --- | --- | --- |
| `idle`、`walk-*`、`sleep` | 是 | 是 | `drag` | 否 |
| `wall-cling-*`、`landing`、`dizzy` | 否 | 否 | `drag` | 否 |
| `sling-ready` | 否 | 否 | `aim` | 否 |
| `drag-*` | 否 | 否 | `null` | 是 |
| 飞行、碰撞、瞄准、弹弓移动、`heart`、`punched-*`、`playing` | 否 | 否 | `null` | 否 |

因此受击反应以及弹弓瞄准、飞行和返回过程中，即使指针仍命中宠物，也不会响应滚轮工具切换、显示其他互动或切入自由拖拽。`punched-*` 结束以及弹弓完成或取消后，桌面互动工具自动恢复为抓取。新的状态必须显式加入能力表；未知状态使用全部关闭的安全默认值。

每个动画帧执行：

```text
fsm.tick(dt)
→ 根据当前状态更新地面或空中物理
→ 解决本机宠物与远程宠物碰撞
→ 解决显示器边界碰撞
→ 绘制状态对应姿态
→ 按状态与运动变化发布：活跃状态最快 50 ms、普通移动最快 80 ms、其他反应最快 100 ms；状态切换立即发布，静止时最长 2 秒补关键帧
```

## 全部状态

### 弹射与瞄准

| 状态值 | 中文含义 | 进入来源 | 离开条件 |
| --- | --- | --- | --- |
| `sling-ready` | 等待发射 | 用户在 `default` 中用滚轮选择弹弓并按下本机宠物，或目标所有者收到远程弹弓 `start` | 按下或收到拖动后进入 `aim-*` |
| `sling-moving` | 走回弹射起点 | 弹弓飞行速度降到停止阈值 | 到达保存的弹射起点后进入 `idle` |
| `aim-left` | 瞄准左侧 | 瞄准拖动时，发射速度方向朝左 | 拖动方向变化或松手 |
| `aim-right` | 瞄准右侧 | 瞄准拖动时，发射速度方向朝右 | 拖动方向变化或松手 |
| `aim-up` | 向上蓄力 | 从 `sling-ready` 按下；水平发射分量绝对值小于 18 | 拖动方向变化或松手 |

`sling-ready`、`sling-moving` 和所有 `aim-*` 都属于常驻 `default` 桌面场景。只有 `sling-ready` 和 `aim-*` 显示弹弓，且只有 `aim-*` 绘制连接宠物的皮筋；不绘制点状预测轨迹。进入 `sling-moving` 后立即隐藏弹弓。弹弓位置由目标所有者根据手势 `start.space` 映射为本机 `launchAnchorPoint`，网络不传绝对弹弓坐标。弹跳停止后仍留在 `default`，目标宠物进入 `sling-moving`，以 `walk` 一级动作沿直线走回保存的弹射起点，再进入 `idle`。

瞄准最大拉伸距离为 150 DIP。松手距离大于 12 DIP 时，以位移乘 `20` 生成初速度，最大初速度为 3000 DIP/s；否则回到 `sling-ready`。

### 自由拖拽

| 状态值 | 中文含义 | 判定 |
| --- | --- | --- |
| `drag-hold` | 被抓住 | 单次指针位移的横纵分量都小于 1.4 |
| `drag-left` | 向左拖动 | 水平分量占主导且 `dx < 0` |
| `drag-right` | 向右拖动 | 水平分量占主导且 `dx >= 0` |
| `drag-up` | 向上拖动 | 垂直分量占主导且 `dy < 0` |
| `drag-down` | 向下拖动 | 垂直分量占主导且 `dy >= 0` |

允许拖拽的地面状态下按住本机宠物进入自由拖拽，释放后进入 `landing`，不会隐式启动弹弓。`sling-ready` 的按下操作固定解释为瞄准；飞行、碰撞、瞄准、弹弓移动、互动反应和游玩状态拒绝开始自由拖拽。默认桌面远程宠物可通过 `grab` 被拖动，也可通过 `slingshot` 手势被向后拉动并由其所有者权威发射。

### 飞行、碰撞与落地

| 状态值 | 中文含义 | 核心规则 |
| --- | --- | --- |
| `fly-rise-left` | 向左上升 | `vx < 0` 且 `vy < -35` |
| `fly-rise-right` | 向右上升 | `vx >= 0` 且 `vy < -35` |
| `fly-fall-left` | 向左下落 | `vx < 0` 且 `vy >= -35` |
| `fly-fall-right` | 向右下落 | `vx >= 0` 且 `vy >= -35` |
| `fly-left` | 弹弓向左移动 | 弹弓飞行中 `vx < 0` |
| `fly-right` | 弹弓向右移动 | 弹弓飞行中 `vx > 0`；仅 `vx === 0` 时沿用上一次朝向 |
| `fly-up` | 旧版弹弓向上移动 | 仅为旧快照显示兼容保留，本机不再进入 |
| `fly-down` | 旧版弹弓向下移动 | 仅为旧快照显示兼容保留，本机不再进入 |
| `impact` | 碰撞反弹 | 与边界或宠物碰撞速度大于 150 时进入；0.13 秒后按速度恢复飞行状态 |
| `landing` | 落地缓冲 | 普通飞行按原有低速/超时规则进入；弹弓不进入此状态 |

普通飞行的基础重力是 920 DIP/s²；弹弓飞行将重力覆盖为 0 DIP/s²。默认场景通过 Canvas 物理引擎以固定 120 Hz tick 推进，渲染帧率不直接改变积分步长。弹弓保持 0.68 的边界碰撞恢复系数，不使用随机加速、高弹或混沌转向。弹弓飞行按 60 Hz 等效每帧乘 `0.99` 持续衰减速度；落地反弹时还会施加切向衰减。每次物理更新和边界反弹后，状态机严格按水平速度正负切换 `fly-left` / `fly-right`，并使用 `walk` 一级移动动作；只有 `vx === 0` 时沿用最近的左右朝向，侧边反弹后立即换向。顶部、地面和左右屏幕边界都参与反弹，弹弓飞行碰到侧边不会进入抓墙。合速度不高于 55 DIP/s 时，模拟把 `vx/vy` 同时设为 0 并进入 `sling-moving`，随后以 200 DIP/s 沿直线走回弹射起点；抵达后进入 `idle`。正式 renderer 与开发 mock 均调用 `engine/scene/physics.js` 中同一组弹弓发射、飞行、反弹、停止和返回函数，不再各自维护物理常量或结束逻辑。不再使用飞行时长作为弹弓终点。

本机宠物与远程宠物使用椭圆碰撞近似，计算穿透修正、相对速度、弹性冲量、切向摩擦和接触去抖。解算只修改本机宠物；每个所有者各自决定自己的最终状态。

### 地面行为

| 状态值 | 中文含义 | 离开条件 |
| --- | --- | --- |
| `wall-cling-left` | 抓住左侧屏幕边缘 | 停留 1.4–3.2 秒后向右离开；拖拽或切换场景可立即打断 |
| `wall-cling-right` | 抓住右侧屏幕边缘 | 停留 1.4–3.2 秒后向左离开；拖拽或切换场景可立即打断 |
| `idle` | 原地待机 | 随机等待 2.2–7.7 秒后随机进入左右爬行 |
| `walk-left` | 向左爬行 | 到达屏幕边缘后抓墙；计时结束后待机或转向 |
| `walk-right` | 向右爬行 | 到达屏幕边缘后抓墙；计时结束后待机或转向 |
| `sleep` | 睡眠 | 待机结束时有 18% 概率进入；6 秒后醒来 |
| `dizzy` | 眩晕 | 碰撞速度超过 700 时进入；1.8 秒后恢复待机 |

爬行速度为 36 DIP/s。进入 `idle`、`walk-*` 或 `landing` 会清零速度；进入 `idle`/`landing` 还会复位旋转。

`sleep` 和 `dizzy` 是物理状态，也是 pethop v4 的一级状态名称。一级状态绑定动画，动画的每一帧再绑定归一化 ellipse 或凸 polygon；宠物包缺少对应状态或动画时，分别回退到 `idle` 和 `hit/idle`。

默认桌面巡游（含走到屏幕边缘后的抓墙停留）与睡眠姿态始终保持正立，只保留帧动画、轻微位移和缩放；弹弓、碰撞和互动反应的旋转表现不受此规则影响。`impact` 和 `punched-*` 的受击表现只保留旋转，不再对本机或远程宠物施加额外的横向拉伸或纵向压缩。

鼠标悬停在本机宠物上时，只有 `idle`、`walk-*` 和 `sleep` 允许使用 `interact` 一级动画显示“开心”姿势并暂停状态计时、移动和碰撞解算；移出后从暂停点恢复。进入自由拖拽后继续使用 `interact`，但位置由指针控制。飞行、弹弓、瞄准、落地、碰撞、抓墙、眩晕、爱心、受击和游玩状态不会被 hover 表现覆盖或暂停。受击锁定持续到击退后走回原位的整个恢复过程结束：期间忽略 hover、本机指针操作、远程爱心/抓取/弹弓等互动以及碰撞或巡游计时触发的其他状态转换，只允许受击流程自身切换到走回原位并最终回到 `idle`。即使恢复阶段已临时使用 `walk-*`，也不会变成 `interact` 或被其他状态抢占。因此互动过程中不会进入睡眠，弹弓轨迹也不会被悬停冻结。

hover 表现不会改变正式 `state` 或发布新的网络状态，但公开场景姿势会发布 `interact`；仅允许暂停的 hover 状态把公开速度置零，使远程副本保持静止。宠物包缺少 `interact` 时使用原姿势或通用 `idle` 回退，且不触发暂停。

### 场景游玩状态

| 状态值 | 中文含义 | 行为 |
| --- | --- | --- |
| `playing` | 游玩中 | 本机进入 Runner 或滑雪场景后使用；桌面世界坐标保持进入前的位置，场景动画和移动由 `scenePose + transform` 独立表达 |

`playing` 不参与桌面物理、碰撞或漫游。未进入同一场景的客户端可在本机缓存的最后桌面位置显示宠物和“正在玩：具体游戏”标记；右键可加入支持联机的同一 `sceneId + sessionId`，加入后才使用场景坐标及场景动画。退出游戏后恢复为 `idle`。

### 远程互动反应

| 状态值 | 中文含义 | 行为 |
| --- | --- | --- |
| `punched-left` | 被锤向左 | 记录受击位置并设置水平 `vx = -520`、`vy = 0`；不施加重力，0.34 秒后切换走路动画并返回受击位置 |
| `punched-right` | 被锤向右 | 记录受击位置并设置水平 `vx = 520`、`vy = 0`；不施加重力，0.34 秒后切换走路动画并返回受击位置 |
| `heart` | 爱心反应 | 独占持续 1.15 秒，期间忽略 hover、指针、其他互动和状态转换，并显示默认指针；结束后地面进入 `idle`，空中恢复飞行状态 |
| `drag-hold`（远程抓取） | 被对方拖动 | 仅在默认桌面展示中按可移动矩形的 `u/v` 跟随对方指针；松开或发起方断开后以相同基础姿态进入 `idle` 并停在最终位置 |

收到由服务器向房间广播的 `pet.interaction` 后，只有目标宠物的所有者会让自己的正式状态机进入 `punched-*`、`heart`、抓取期间的 `drag-hold` 或弹弓的 `sling-ready / aim-* / fly-*`，随后持续发布权威快照，使房间内所有客户端同步看到状态和位置。第三方客户端按 `targetPetId + grabId` 临时缓存弹弓手势：以 `start.space` 在自己的显示器映射固定锚点，以目标所有者的权威位置绘制皮筋，并在 `stop`、5 秒超时、目标或操作者断线时清理；该缓存只负责表现，不参与物理。`grab` 与 `slingshot` 的 `start/change/stop` 只携带显示器局部 `u/v`，不携带绝对桌面像素；弹弓所有者以 `start.space` 保存发射起点，以 `stop.space` 计算反向速度，并独立模拟反弹和返回。普通抓取不限制持续时间，弹弓由双方独立执行 5 秒上限；发起方的即时预览不会写入远端状态。

## 主要转换图

```mermaid
stateDiagram-v2
    [*] --> idle
    idle --> walk_left: 随机漫游
    idle --> walk_right: 随机漫游
    walk_left --> wall_cling_left: 到达左边缘
    walk_right --> wall_cling_right: 到达右边缘
    wall_cling_left --> walk_right: 自动离墙
    wall_cling_right --> walk_left: 自动离墙
    walk_left --> idle: 休息
    walk_right --> idle: 休息
    walk_left --> walk_right: 到边缘或转向
    walk_right --> walk_left: 到边缘或转向

    idle --> drag_hold: 按住
    walk_left --> drag_hold: 按住
    walk_right --> drag_hold: 按住
    drag_hold --> drag_left: 向左拖
    drag_hold --> drag_right: 向右拖
    drag_hold --> drag_up: 向上拖
    drag_hold --> drag_down: 向下拖
    drag_left --> landing: 远离锚点释放
    drag_right --> landing: 远离锚点释放
    drag_up --> landing: 远离锚点释放
    drag_down --> landing: 远离锚点释放

    sling_ready --> aim_up: 按住
    aim_up --> aim_left: 改变方向
    aim_up --> aim_right: 改变方向
    aim_left --> fly_left: 松手发射
    aim_right --> fly_right: 松手发射
    aim_up --> fly_up: 松手发射

    fly_left --> fly_up: 竖直速度占主导
    fly_left --> fly_down: 竖直速度占主导
    fly_right --> fly_up: 竖直速度占主导
    fly_right --> fly_down: 竖直速度占主导
    fly_up --> fly_left: 水平速度占主导
    fly_up --> fly_right: 水平速度占主导
    fly_down --> fly_left: 水平速度占主导
    fly_down --> fly_right: 水平速度占主导
    fly_left --> idle: 低速后瞬移回起点
    fly_right --> idle: 低速后瞬移回起点
    fly_up --> idle: 低速后瞬移回起点
    fly_down --> idle: 低速后瞬移回起点

    fly_rise_left --> fly_fall_left: 速度改变
    fly_rise_right --> fly_fall_right: 速度改变
    fly_fall_left --> impact: 碰撞
    fly_fall_right --> impact: 碰撞
    impact --> fly_rise_left: 速度改变
    impact --> fly_rise_right: 速度改变
    fly_fall_left --> landing: 稳定
    fly_fall_right --> landing: 稳定
    landing --> idle: 缓冲完成
```

图中省略了任意普通状态到拖拽、菜单重置到 `sling-ready`，以及 `heart`/`punched-*` 的中断路径。旧 v4 状态图只在包载入时转换；运行时统一映射到 `idle / walk / run / jump / hit / dizzy / sleep / interact` 一级动作，并由独立方向选择包内帧动画。

公开一级动作不再编码方向：默认桌面巡游和弹弓飞行发布 `walk`，Runner 和滑雪的地面高速移动发布 `run`，其他腾空和默认场景飞行发布 `jump`；左右朝向由独立的 `direction` 表达。内部仍可用 `walk-right/left` 等名称索引素材帧。旧 v3/v4 包只在资源载入时把 `move-*` 一次性转换为规范动作，逐帧运行路径不再执行兼容回退。

## 网络语义

普通快照发送 `state`、`stateAgeMs`、`direction`、`rotation`、位置和速度。场景姿态使用 `state: "playing"`，且只发送当前场景坐标系统编码的 `transform`；不同时携带桌面位置。远程端不会运行完整状态机，只根据状态选择简化姿态，并在场景坐标系内对 transform 做插值。因此：

- 状态值是跨版本兼容面。
- `reason`、`previous`、技能 ID 和转换次数不发送。
- 远程端不根据 `stateAgeMs` 驱动动画，目前只保存最新状态。
- 未知远程状态不会导致网络层拒绝，只会落入普通远程渲染；这是已知校验缺口。

## 修改检查单

新增或调整状态时同步检查：

1. `State` 与 `stateLabels`。
2. `src/pet-state-model.js` 中的状态分组与四项能力。
3. 输入守卫、物理和计时转换。
4. `poseForState()`、`drawRemotePets()` 和弹弓派生逻辑。
5. `runFsmSelfTest()`。
6. `scripts/mock-client.js`、网络兼容性和本文档。
