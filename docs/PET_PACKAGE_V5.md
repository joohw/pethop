# pethop 宠物包 v5

## 文件扩展名与安装

`.pethop` 是唯一可安装的宠物包扩展名。它使用标准 ZIP 容器，但把文件直接命名为 `.zip` 不会被安装入口接受。HUD 宠物包面板支持把单个 `.pethop` 文件直接拖入面板，或通过文件选择器安装。

把 `.pethop` 拖到桌面上的本机宠物轮廓时，应用会安装并立即启用该包。同 ID 已存在时，登记项切换到新内容哈希目录，并在登记成功后删除旧目录；新包校验失败则保留旧安装和当前宠物。HUD 宠物包面板的拖入仅安装，不自动启用。

发布物必须命名为 `<pet-id>.pethop`，并且只能包含一个 `*.pet.json` 以及该 manifest 实际引用的图片资源。`.pet.json` 是包内 manifest 文件名约定，不是可独立安装的外部格式。

## 动作姿态契约

每个动作必须形成可读的“首帧—中间关键帧—尾帧”序列。首帧负责承接进入动作前的姿态与锚点；中间帧必须明确表现该动作的关键极值；尾帧必须能够回到基础姿态，或为循环的首帧建立自然接缝。不能用整张图片的平移、旋转、缩放或重复帧代替真实姿态变化。

- `idle`：首帧为落地中性姿态，中间帧表现呼吸、眨眼或轻微重心变化，尾帧平静回到循环起点。
- `walk / run`：首帧为一侧接触，中间帧包含经过姿态和相反侧接触，尾帧自然引回第一次接触；两侧脚区都必须运动。
- `jump`：所有帧的底部中心根点保持在同一个声明锚点；首帧表现预备/起跳，中间帧通过收腿、伸展和身体轮廓表现腾空，尾帧表现落地恢复。重力和垂直位移由程序 Transform 控制，不能把整只角色在图片画布内上移。
- `hit`：首帧建立受力，中间帧是最清楚的后坐或压缩极值，尾帧保持可读的受击定格或恢复。
- `dizzy / sleep`：首尾必须形成平滑循环，中间帧分别表现相反倾斜/环绕和缓慢呼吸变化。
- `interact`：首帧为交互预备，中间帧清楚表现手势，尾帧回向 idle；只有特效移动而角色不动不算有效动作。

Hatch QA 会自动拒绝缺少首中尾覆盖、重复姿态、错误步态接触、锚点或比例漂移、在画布内移动根点的 jump、动作极值不明显以及严重循环接缝。机器检查不能识别所有语义错误，打包前仍需人工确认动作名称、受力方向、解剖和角色身份一致。

v5 的一级动作是 `idle / walk / run / jump / hit / dizzy / sleep / interact`。`idle`、`walk` 和 `jump` 必须存在；每个动作至少提供 `directions.right`，可额外提供最多八个方向。

## 动画与碰撞形状

虽然 `formatVersion` 仍为 `5`，v5 的实际内容已经采用 Godot 风格的资源与轨道模型：图片帧只描述视觉内容；顶层 `collisionShapes` 是可复用的 `Shape2D` 资源；每个动画的 `collisionTrack` 按时间点把一个 `CollisionShape2D` 切换到对应 shape，或临时关闭碰撞。

```json
{
  "formatVersion": 5,
  "id": "example-pet",
  "name": "示例宠物",
  "grid": {
    "width": 192,
    "height": 208,
    "anchor": { "x": 0.5, "y": 0.951923 }
  },
  "collisionShapes": {
    "body-standing": {
      "type": "ellipse",
      "radiusX": 0.38,
      "radiusY": 0.4,
      "offsetX": 0,
      "offsetY": 0.06
    },
    "body-walking": {
      "type": "polygon",
      "points": [{ "x": -0.3, "y": -0.4 }, { "x": 0.3, "y": -0.4 }, { "x": 0.35, "y": 0.4 }, { "x": -0.35, "y": 0.4 }]
    }
  },
  "actions": {
    "idle": {
      "directions": {
        "right": {
          "frames": [{ "image": "./actions/idle/000.webp" }],
          "collisionTrack": [{ "time": 0, "shape": "body-standing" }],
          "fps": 6,
          "playback": "loop"
        }
      }
    },
    "walk": {
      "directions": {
        "right": {
          "frames": [{ "image": "./actions/walk-right/000.webp" }],
          "collisionTrack": [{ "time": 0, "shape": "body-walking" }],
          "fps": 8,
          "playback": "loop"
        }
      }
    },
    "jump": {
      "directions": {
        "right": {
          "frames": [{ "image": "./actions/jump/000.webp" }],
          "collisionTrack": [{ "time": 0, "enabled": false }],
          "fps": 10,
          "playback": "once-hold"
        }
      }
    }
  }
}
```

每个 track keyframe 必须有从 `0` 开始、严格递增的 `time`（秒）。启用碰撞的 keyframe 必须引用 `collisionShapes` 中已有的 `shape`；`{ "enabled": false }` 可以显式停用该时间段的碰撞。方向镜像会同时镜像图片和当前 Shape2D。

运行时结构是 `Actor2D → SpriteNode + CollisionShape2D`：Sprite 不持有物理形状；`CollisionShape2D` 继承 Actor 的平移、旋转和缩放，再由轨道选择局部 shape。调试层绘制的网格、锚点和碰撞形状均为本地几何，绝不进入网络姿态。

目录式 v4 和 atlas v3 继续兼容。v4 的逐帧 `collider` 会在加载时转换成内部轨道；新的 v5 包不能再把 `collider` 写进 `frames[*]`。此资源格式调整本身不修改联网协议；当前 `PROTOCOL_VERSION = 21` 来自后续新增远程弹弓互动，与宠物包格式无关。
