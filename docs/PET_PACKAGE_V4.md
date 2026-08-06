# pethop 宠物包 v4

pethop v4 是目录式宠物包。一个包由 JSON manifest 与若干独立静态图片帧组成，不再要求把所有动作排进一张 atlas。应用只解码图片，不执行包内脚本；状态触发、输入、物理与联网权威仍由运行时负责。

## 目录结构

推荐按状态组织资源：

```text
my-pet/
├── my-pet.pet.json
└── states/
    ├── idle/
    │   ├── 000.webp
    │   └── 001.webp
    ├── move-right/
    │   ├── 000.webp
    │   └── 001.webp
    └── hit/
        └── 000.webp
```

图片帧可使用 PNG、JPEG 或 WebP。每个状态最多 64 帧，每帧最大 2 MiB；建议所有帧使用相同画布尺寸和锚点。当前内置资源仍以 192×208 为标准帧画布。

一级状态名固定为：

```text
idle / move-right / move-left / move-up / move-down /
hit / dizzy / sleep / interact
```

这些名称也是 `pet.pose.basePose` 的兼容面。宠物包不能增加跨客户端的一​​级状态，但可以只提供素材实际支持的子集；`idle` 与 `move-right` 必须存在。

## Manifest

```json
{
  "formatVersion": 4,
  "id": "my-pet",
  "name": "我的宠物",
  "states": {
    "idle": {
      "animation": {
        "frames": [
          "./states/idle/000.webp",
          "./states/idle/001.webp"
        ],
        "fps": 4,
        "playback": "loop"
      },
      "collider": {
        "type": "ellipse",
        "radiusX": 0.34,
        "radiusY": 0.41,
        "offsetX": 0,
        "offsetY": 0.04
      },
      "transitions": ["move-right", "hit"]
    },
    "move-right": {
      "animation": {
        "frames": ["./states/move-right/000.webp"],
        "fps": 10,
        "playback": "loop"
      },
      "collider": {
        "type": "ellipse",
        "radiusX": 0.38,
        "radiusY": 0.36,
        "offsetX": 0,
        "offsetY": 0.08
      },
      "transitions": "*"
    },
    "hit": {
      "animation": {
        "frames": ["./states/hit/000.webp"],
        "fps": 12,
        "playback": "once-hold"
      },
      "collider": {
        "type": "ellipse",
        "radiusX": 0.42,
        "radiusY": 0.3,
        "offsetX": 0,
        "offsetY": 0.1
      },
      "transitions": ["idle"]
    }
  }
}
```

`animation.frames` 按播放顺序直接引用图片，无需裁剪。`fps` 范围为大于 0 且不超过 30；`playback` 可为 `loop`、`once` 或 `once-hold`。

## 状态转换

运行时先把桌面语义状态映射为一级状态，例如：

```text
walk-left       → move-left
fly-rise-right  → move-up
punched-left    → hit
heart           → interact
```

一级状态变化时，`transitions` 决定转换是否允许；写成 `"*"` 表示允许转到包内任意已声明状态。宠物包只声明边，不声明触发条件或执行代码。

目前 v4 已支持状态动画、状态转换约束和状态碰撞体。专用的“过渡动画/派生状态自动插入”仍属于后续状态机能力，不能仅靠添加未登记的状态名实现。

## 状态碰撞体

当前碰撞体类型固定为 `ellipse`，与 Canvas 物理引擎和调试 overlay 使用同一种结构：

| 字段 | 范围 | 含义 |
| --- | --- | --- |
| `radiusX` | `0.01–0.5` | 相对绘制宽度的水平半径 |
| `radiusY` | `0.01–0.5` | 相对绘制高度的垂直半径 |
| `offsetX` | `-0.5–0.5` | 相对绘制宽度的中心水平偏移 |
| `offsetY` | `-0.5–0.5` | 相对绘制高度的中心垂直偏移 |

运行时把归一化数值转换为 DIP，并叠加旋转、缩放、翻转和 bob transform。显示器切换与网络 `u/v` 仍使用全部姿态透明轮廓的合并外包络，不会因当前状态的小碰撞体而跳动。

## 导入、ZIP 与联网

- 可直接选择 `*.pet.json`；应用会复制 manifest 及其引用的所有帧。
- 也可把整个目录压成 ZIP；ZIP 必须且只能包含一个 `*.pet.json`。
- manifest 最大 128 KiB；ZIP 和解压后总大小均最大 10 MiB；最多 256 个条目。
- 资源路径必须留在 manifest 目录或 ZIP 根目录内，禁止绝对路径、盘符、反斜杠和路径穿越。
- 导入只安装被 manifest 引用的图片，忽略并且不执行脚本等额外文件。
- 联网协议 v8 将 v4 目录包打成内容寻址 ZIP bundle：局域网可内联 Data URL，宠联网存入 R2；高频快照只携带 bundle 哈希。

## v3 兼容

应用继续接受 `formatVersion: 3` 的固定网格 atlas。没有 `states` 的 v3 包会获得默认椭圆碰撞体和宽松状态图。新包应使用 v4；v1/v2 与裸图片不再支持。
