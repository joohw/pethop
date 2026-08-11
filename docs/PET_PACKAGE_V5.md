# pethop 宠物包 v5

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

目录式 v4 和 atlas v3 继续兼容。v4 的逐帧 `collider` 会在加载时转换成内部轨道；新的 v5 包不能再把 `collider` 写进 `frames[*]`。此资源格式调整不修改联网协议：`PROTOCOL_VERSION` 保持为 20。
