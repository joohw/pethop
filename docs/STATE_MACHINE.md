# 宠物有限状态机

本文描述 `src/renderer.js` 中当前实际运行的 `PetStateMachine`。状态值同时进入网络快照，因此英文值是协议的一部分，不应仅为修改 UI 文案而改变。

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
| `sling-ready` | 等待发射 | 用户在 `default` 中显式启动弹弓 | 按下宠物进入 `aim-up` |
| `sling-moving` | 旧版返回弹射起点 | 仅为旧快照显示兼容保留，本机不再进入 | 收到后按移动姿态渲染 |
| `aim-left` | 瞄准左侧 | 瞄准拖动时，发射速度方向朝左 | 拖动方向变化或松手 |
| `aim-right` | 瞄准右侧 | 瞄准拖动时，发射速度方向朝右 | 拖动方向变化或松手 |
| `aim-up` | 向上蓄力 | 从 `sling-ready` 按下；水平发射分量绝对值小于 18 | 拖动方向变化或松手 |

`sling-ready`、`sling-moving` 和所有 `aim-*` 都属于常驻 `default` 桌面场景。只有 `aim-*` 绘制连接宠物的皮筋；不绘制点状预测轨迹。弹弓位置由本机 `launchAnchorPoint` 或远程宠物位置派生，网络不传弹弓坐标。弹跳结束后仍留在 `default`，本机直接瞬移回保存的弹射起点并进入 `idle`；`sling-moving` 仅为旧快照显示兼容保留。

瞄准最大拉伸距离为 150 DIP。松手距离大于 12 DIP 时，以位移乘 `20` 生成初速度，最大初速度为 3000 DIP/s；否则回到 `sling-ready`。

### 自由拖拽

| 状态值 | 中文含义 | 判定 |
| --- | --- | --- |
| `drag-hold` | 被抓住 | 单次指针位移的横纵分量都小于 1.4 |
| `drag-left` | 向左拖动 | 水平分量占主导且 `dx < 0` |
| `drag-right` | 向右拖动 | 水平分量占主导且 `dx >= 0` |
| `drag-up` | 向上拖动 | 垂直分量占主导且 `dy < 0` |
| `drag-down` | 向下拖动 | 垂直分量占主导且 `dy >= 0` |

普通状态下按住本机宠物进入自由拖拽，释放后进入 `landing`，不会隐式启动弹弓。用户显式启动弹弓后，释放到发射锚点附近会回到 `sling-ready`。远程宠物不能被拖拽。

### 飞行、碰撞与落地

| 状态值 | 中文含义 | 核心规则 |
| --- | --- | --- |
| `fly-rise-left` | 向左上升 | `vx < 0` 且 `vy < -35` |
| `fly-rise-right` | 向右上升 | `vx >= 0` 且 `vy < -35` |
| `fly-fall-left` | 向左下落 | `vx < 0` 且 `vy >= -35` |
| `fly-fall-right` | 向右下落 | `vx >= 0` 且 `vy >= -35` |
| `fly-left` | 弹弓向左移动 | 弹弓飞行中 `abs(vx) >= abs(vy)` 且 `vx < 0` |
| `fly-right` | 弹弓向右移动 | 弹弓飞行中 `abs(vx) >= abs(vy)` 且 `vx >= 0` |
| `fly-up` | 弹弓向上移动 | 弹弓飞行中 `abs(vy) > abs(vx)` 且 `vy < 0` |
| `fly-down` | 弹弓向下移动 | 弹弓飞行中 `abs(vy) > abs(vx)` 且 `vy >= 0` |
| `impact` | 碰撞反弹 | 与边界或宠物碰撞速度大于 150 时进入；0.13 秒后按速度恢复飞行状态 |
| `landing` | 落地缓冲 | 普通飞行按原有低速/超时规则进入；弹弓不进入此状态 |

普通飞行的基础重力是 920 DIP/s²；弹弓飞行将重力覆盖为 0 DIP/s²。默认场景通过 Canvas 物理引擎以固定 120 Hz tick 推进，渲染帧率不直接改变积分步长。弹弓保持 0.68 的边界碰撞恢复系数，不使用随机加速、高弹或混沌转向。弹弓飞行按 60 Hz 等效每帧乘 `0.99` 持续衰减速度；落地反弹时还会施加切向衰减。每次物理更新和边界反弹后，状态机按绝对值更大的速度分量切换 `fly-left/right/up/down`，并选择对应的 `move-left/right/up/down` 一级动画。顶部、地面和左右屏幕边界都参与反弹，弹弓飞行碰到侧边不会进入抓墙。合速度不高于 55 DIP/s 时，模拟把 `vx/vy` 同时设为 0、瞬移回弹射起点并进入 `idle`；不再使用飞行时长作为弹弓终点。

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

### 场景游玩状态

| 状态值 | 中文含义 | 行为 |
| --- | --- | --- |
| `playing` | 游玩中 | 本机进入 Runner 或滑雪场景后使用；桌面世界坐标保持进入前的位置，场景动画和移动由 `scenePose + sceneSpace` 独立表达 |

`playing` 不参与桌面物理、碰撞或漫游。未进入同一场景的客户端在冻结的桌面位置显示宠物和“正在玩：具体游戏”标记；右键可加入支持联机的同一 `sceneId + sessionId`，加入后才使用场景坐标及场景动画。退出游戏后恢复为 `idle`。

### 远程互动反应

| 状态值 | 中文含义 | 行为 |
| --- | --- | --- |
| `punched-left` | 被锤向左 | 记录受击位置并设置水平 `vx = -520`、`vy = 0`；不施加重力，0.34 秒后切换走路动画并返回受击位置 |
| `punched-right` | 被锤向右 | 记录受击位置并设置水平 `vx = 520`、`vy = 0`；不施加重力，0.34 秒后切换走路动画并返回受击位置 |
| `heart` | 爱心反应 | 地面持续 1.15 秒后进入 `idle`；空中持续 1.15 秒后恢复飞行状态 |

收到 `pet.interaction` 后，只有目标宠物的所有者会让自己的正式状态机进入 `punched-*` 或 `heart`，随后通过快照同步。发起方仅在远程副本上即时显示命中或爱心反馈。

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

图中省略了任意普通状态到拖拽、菜单重置到 `sling-ready`，以及 `heart`/`punched-*` 的中断路径。v4 包可以在一级状态层限制这些转换；内置包使用 `transitions: "*"` 保持当前全部行为。

## 网络语义

普通快照发送 `state`、`stateAgeMs`、`direction`、`rotation`、位置和速度。场景姿态使用 `state: "playing"`，并将冻结的桌面 `space` 与持续变化的 `sceneSpace` 分开发送。远程端不会运行完整状态机，只根据状态选择简化姿态，并对位置做插值。因此：

- 状态值是跨版本兼容面。
- `reason`、`previous`、技能 ID 和转换次数不发送。
- 远程端不根据 `stateAgeMs` 驱动动画，目前只保存最新状态。
- 未知远程状态不会导致网络层拒绝，只会落入普通远程渲染；这是已知校验缺口。

## 修改检查单

新增或调整状态时同步检查：

1. `State` 与 `stateLabels`。
2. `airborneStates`、`aimingStates`、`draggingStates`。
3. 输入、物理和计时转换。
4. `poseForState()`、`drawRemotePets()` 和弹弓派生逻辑。
5. `runFsmSelfTest()`。
6. `scripts/mock-client.js`、网络兼容性和本文档。
