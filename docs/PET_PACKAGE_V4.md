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

这些名称只属于 v4 包内的旧素材与状态结构。载入时会一次性转换为规范的 `idle / walk / jump / …` 运行时动作，`pet.pose.basePose` 不再接受 `move-*`；宠物包仍必须提供 `idle` 与 `move-right`，以便完成确定性转换。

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
          {
            "image": "./states/idle/000.webp",
            "collider": {
              "type": "ellipse",
              "radiusX": 0.34,
              "radiusY": 0.41,
              "offsetX": 0,
              "offsetY": 0.04
            }
          },
          {
            "image": "./states/idle/001.webp",
            "collider": {
              "type": "polygon",
              "points": [
                { "x": -0.28, "y": -0.3 },
                { "x": 0.28, "y": -0.3 },
                { "x": 0.34, "y": 0.35 },
                { "x": -0.34, "y": 0.35 }
              ]
            }
          }
        ],
        "fps": 4,
        "playback": "loop"
      },
      "transitions": ["move-right", "hit"]
    },
    "move-right": {
      "animation": {
        "frames": [{
          "image": "./states/move-right/000.webp",
          "collider": {
            "type": "ellipse",
            "radiusX": 0.38,
            "radiusY": 0.36,
            "offsetX": 0,
            "offsetY": 0.08
          }
        }],
        "fps": 10,
        "playback": "loop"
      },
      "transitions": "*"
    },
    "hit": {
      "animation": {
        "frames": [{
          "image": "./states/hit/000.webp",
          "collider": {
            "type": "ellipse",
            "radiusX": 0.42,
            "radiusY": 0.3,
            "offsetX": 0,
            "offsetY": 0.1
          }
        }],
        "fps": 12,
        "playback": "once-hold"
      },
      "transitions": ["idle"]
    }
  }
}
```

`animation.frames` 按播放顺序提供 `{ image, collider }`。每帧都必须独立声明图片和碰撞体；v4 不提供状态级碰撞体，也不接受仅包含路径字符串的旧草案。`fps` 范围为大于 0 且不超过 30；`playback` 可为 `loop`、`once` 或 `once-hold`。

## 状态转换

运行时先把桌面语义状态映射为一级状态，例如：

```text
walk-left       → move-left
fly-rise-right  → move-up
punched-left    → hit
heart           → interact
```

一级状态变化时，`transitions` 决定转换是否允许；写成 `"*"` 表示允许转到包内任意已声明状态。宠物包只声明边，不声明触发条件或执行代码。

目前 v4 已支持状态动画、状态转换约束和逐帧碰撞体。专用的“过渡动画/派生状态自动插入”仍属于后续状态机能力，不能仅靠添加未登记的状态名实现。

## 逐帧碰撞体

碰撞体可为 `ellipse` 或 `polygon`。坐标以图片中心为原点并相对帧宽高归一化；运行时按当前动画帧选择碰撞体。

`ellipse`：

| 字段 | 范围 | 含义 |
| --- | --- | --- |
| `radiusX` | `0.01–0.5` | 相对绘制宽度的水平半径 |
| `radiusY` | `0.01–0.5` | 相对绘制高度的垂直半径 |
| `offsetX` | `-0.5–0.5` | 相对绘制宽度的中心水平偏移 |
| `offsetY` | `-0.5–0.5` | 相对绘制高度的中心垂直偏移 |

`polygon` 使用 3–16 个 `{ x, y }` 点；每个坐标范围为 `-0.5–0.5`。点必须沿顺时针或逆时针顺序组成严格凸多边形，不能自交、凹陷或包含共线转角。

运行时把归一化数值转换为 DIP，并叠加旋转、缩放、翻转和 bob transform。polygon/ellipse 组合通过 SAT 求解；ellipse 在 SAT 中使用固定分段的凸近似。碰撞体 overlay 仅在开发模式显示，生产构建不会暴露调试开关。显示器切换与网络 `u/v` 仍使用全部姿态透明轮廓的合并外包络，不会因逐帧碰撞体变化而跳动。

## `.pethop` 安装与联网

- 应用安装入口只接受 `.pethop`；独立 `*.pet.json` 与 `.zip` 不再支持安装。
- `.pethop` 使用 ZIP 容器，必须且只能包含一个 `*.pet.json`。
- manifest 最大 128 KiB；ZIP 和解压后总大小均最大 10 MiB；最多 256 个条目。
- 资源路径必须留在 manifest 目录或 ZIP 根目录内，禁止绝对路径、盘符、反斜杠和路径穿越。
- 导入只安装被 manifest 引用的图片，忽略并且不执行脚本等额外文件。
- 联网协议 v8 将 v4 目录包打成内容寻址 ZIP bundle：局域网可内联 Data URL，宠联网存入 R2；高频快照只携带 bundle 哈希。

## v3 兼容

应用继续接受 `formatVersion: 3` 的固定网格 atlas。没有 `states` 的 v3 包会获得默认椭圆碰撞体和宽松状态图。新包应使用 v4；v1/v2 与裸图片不再支持。
