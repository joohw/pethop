# pethop 宠物包 v3

pethop v3 是破坏式的新宠物包格式，只支持固定网格的多帧 atlas，不兼容旧 `pet.image` 和 `pet.poses`。

> 当前推荐格式是 [pethop v4](PET_PACKAGE_V4.md)。应用仍兼容导入 v3，并在加载时自动补充默认状态转换与碰撞体。

## 帧网格

- 单格：192×208
- 列数：8
- 行数：9
- 完整模板：1536×1872
- 背景：透明
- 默认锚点：`x = 0.5`、`y = 0.9`

| 行 | 一级动画 | 必需 | 默认播放 |
| ---: | --- | --- | --- |
| 0 | `idle` | 是 | 循环 |
| 1 | `move-right` | 是 | 循环 |
| 2 | `move-left` | 否 | 循环 |
| 3 | `move-up` | 否 | 循环 |
| 4 | `move-down` | 否 | 循环 |
| 5 | `hit` | 否 | 单次并保持末帧 |
| 6 | `dizzy` | 否 | 循环 |
| 7 | `sleep` | 否 | 循环 |
| 8 | `interact` | 否 | 单次 |

`move-left` 可以明确声明为 `move-right` 的水平翻转。角色存在不对称标记、道具、光照或动作时，应提供独立的左移动画。

物理状态和一级动画相互独立。飞行、落地、拖拽、抓墙和弹弓瞄准选择上述一级动画，再叠加旋转、缩放、位移、翻转和透明度 Transform。场景不得增加一级动画或携带图片资源。

规范、示例、网格模板、校验工具和确定性打包工具位于 [pet-hop-hatch](../.agent/skills/pet-hop-hatch/SKILL.md) skill。skill 以 manifest 和 atlas 作为开发源文件，以通过校验的 `<pet-id>.pethop` 作为标准交付物。

## ZIP 分发与导入

宠物包可以把 manifest 和 atlas 放入一个 ZIP 中分发。ZIP 必须满足：

- 必须且只能包含一个 `*.pet.json`。
- `sprite.image` 使用相对于 manifest 的包内路径；允许 manifest 位于子目录。
- 只支持 PNG、JPEG 或 WebP atlas，大小不能超过 2 MiB。
- ZIP 本身和全部文件解压后的总大小都不能超过 10 MiB，文件数不能超过 64。
- 不允许绝对路径、盘符、反斜杠或越过 ZIP 根目录的路径。

应用只安装 `.pethop` 文件；包内读取 manifest 及其引用的 atlas，忽略其他文件且不执行任何脚本。独立 `.pet.json` 与 `.zip` 不再是安装格式。安装只更新本地宠物库，不切换当前宠物；用户随后从“切换宠物”菜单显式启用。内容写入应用用户数据目录下的内容哈希目录，因此原 `.pethop` 文件可以在安装后移动或删除。
