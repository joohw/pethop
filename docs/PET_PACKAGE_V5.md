# pethop 宠物包 v5

v5 的一级动作是 `idle / walk / run / jump / hit / dizzy / sleep / interact`。每个动作都有自己的方向素材集合，`right` 是必需的默认方向；`idle`、`walk` 和 `jump` 三个动作必需，其余可选。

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
  "actions": {
    "idle": {
      "directions": {
        "right": { "frames": [{ "image": "./actions/idle/000.webp", "collider": { "type": "ellipse", "radiusX": 0.38, "radiusY": 0.4, "offsetX": 0, "offsetY": 0.06 } }], "fps": 6, "playback": "loop" }
      }
    },
    "walk": {
      "directions": {
        "right": { "frames": [{ "image": "./actions/walk-right/000.webp", "collider": { "type": "ellipse", "radiusX": 0.38, "radiusY": 0.4, "offsetX": 0.02, "offsetY": 0.06 } }], "fps": 8, "playback": "loop" }
      }
    },
    "jump": {
      "directions": {
        "right": { "frames": [{ "image": "./actions/jump/000.webp", "collider": { "type": "ellipse", "radiusX": 0.36, "radiusY": 0.42, "offsetX": 0, "offsetY": 0.02 } }], "fps": 10, "playback": "once-hold" }
      }
    }
  }
}
```

## 方向与派生

每个动作最多显式提供八个方向：`right / left / up / down / up-right / up-left / down-right / down-left`。解析顺序如下：

1. 优先使用目标方向的显式素材。
2. 缺少 `left / up-left / down-left` 时，分别水平镜像 `right / up-right / down-right`；对应斜向源不存在时，水平镜像 `right`。
3. 其他缺失方向直接复用 `right`，不旋转图片。

镜像同时作用于像素和逐帧碰撞体。这样任何动作只提供 `right` 也能工作，同时允许作者逐步补齐最多八方向的专用画面。缺少 `run` 动作时，运行时回退到同方向 `walk`。

## 网格、帧与碰撞体

`grid` 是像素、参考点和碰撞体共用的逻辑坐标系。当前固定为 `192×208`，锚点 `{x: 0.5, y: 198/208}` 对应像素参考点 `(96,198)`。每个显式动画包含 1–64 张同尺寸 PNG、JPEG 或 WebP 帧，`fps` 范围为 `(0, 30]`，`playback` 为 `loop / once / once-hold`。每帧必须带 ellipse 或凸 polygon 碰撞体。

运行时 sprite 原生携带 `grid` 和 `anchor`，与 `transform`、当前帧 `collider` 一起进入 Sprite engine。开发模式会统一显示黄色逻辑网格、红色锚点和青色碰撞体；这些都是本地引擎调试几何，不进入网络姿态消息。

所有 grounded 动画的每一帧都应把角色底部中心对齐到网格锚点。跳跃可以在网格内纵向位移，但起跳和落地应回到同一锚点。整包保持统一缩放比例；普通姿态可见占用建议为单边 `65%–82%`，保留安全边距的跳跃极限姿态可放宽到 `88%`。

角色本体不应铺满网格，外圈余量留给特效、道具和动作伸展。碰撞体应覆盖角色本体而不是特效或道具外缘；同一角色的普通动作应保持稳定的碰撞尺度，逐帧只调整必要的中心偏移。睡眠、蜷缩或藏入道具等明确改变体态的动作可以整体缩小，并使用协调后的较小碰撞体。

可运行 `python scripts/preview_pet_geometry.py <manifest.pet.json> --output <preview.png> --report <geometry.json>`，按动作分行检查全部帧。预览同时显示完整透明轮廓、最大连续主体轮廓、碰撞体和共享锚点，便于区分角色本体与特效/道具，并对齐同一角色在不同场景中的大小。

应用继续兼容目录式 v4 和 atlas v3。v5 的新 actions 结构通过网络 profile 传播，协议版本因此升级为 11；v10 及更早客户端在 `hello` 阶段会被明确拒绝。
