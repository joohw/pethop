# Changelog

本文件记录面向用户和开发者的重要变更。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)。

日常开发提交先进入 `dev` 并记录在 `Unreleased` 下；只有从 `dev` 合并到 `main` 并打 `vX.Y.Z` 标签的发布才写入具体版本号。

## [Unreleased]

### Added

- 新增 `CONTEXT.md`、`DESIGN.md`、`CONTRIBUTING.md`、`CHANGELOG.md` 和完善后的 `docs/README.md`。
- 新增主进程 `ClientControlCenter` 统一客户端能力通道（`invoke / snapshot / subscribe`）、`src/client-tools.js` 客户端工具目录，以及只依赖该通道的 `HudModel` / `PetHudView`。
- 新增 `AGENTS.md`：明确所有 UI 变更必须由人工在真实桌面环境验收，Agent 只负责代码、非交互式检查和自动化逻辑测试。
- 重新加入 `landing/` 官网源码：Next.js 16 + Vinext + Cloudflare Worker 的新版首页、房间邀请页、404 页面、Windows/macOS 下载重定向与 `/api/latest-release`；宠物画面由桌面内置宠物包真实帧生成精灵图（含自托管 Geist 字体、站点图标与 OG 图）。
- 新增官网自动化测试与生产冒烟脚本，覆盖首页内容与元数据、邀请页房间 ID 校验与 `noindex`、下载重定向与版本 API 的失败关闭、动画清单与桌面宠物包同步、构建资源完整性，以及 `pethop-landing` 独立 Worker 配置边界。

### Changed

- 文档统一按 `dev` 日常开发、`main` 主线发布的模型维护，并补充 PR 检查清单和文档索引。
- `npm run dev` 改为先以 watch 模式构建 HUD 面板产物，再启动 Electron；启动子进程时移除继承的 `ELECTRON_RUN_AS_NODE`，避免 Electron 被误作 Node 运行。`npm run dev:ui` 只运行面板构建监听。
- 统一领域模型：新增 `World` 显示拓扑与坐标抽象，将 `SceneCoordinator`/`GameRegistry`/`ScenePetRegistry`/`SceneAvatarBinding`/`RemoteScenePoseBuffer` 重命名为 `SceneRuntime`/`SceneRegistry`/`SceneCharacterRegistry`/`CharacterPoseBinding`/`RemoteCharacterPoseBuffer`，远程宠物表现层改为 `RemoteCharacterPresentationSystem`，并在 `CONTEXT.md` 中定义 World / Scene / Character / Pet / Actor / Replica / Presentation 的边界与代码映射。
- `README.md` 新增领域模型说明，明确 World / Scene / Character 是项目自有抽象，不依赖 Godot、Unity 或 Unreal 运行时；Godot 风格仅用于场景图节点命名与 v5 宠物包碰撞模型。
- 桌面主要控制入口改为屏幕底部居中的横向 HUD：可直接切换移动、弹弓、捶打、爱心工具，并展开控制中心完成宠物与显示器切换、打开各独立功能面板、退出房间、安装更新和退出应用。
- 默认桌面滚轮工具顺序统一为“移动 / 弹弓 / 捶打 / 爱心”，默认工具由抓取更名为“移动”；工具状态通过统一客户端通道同步，受击与弹弓执行期间仍保持锁定。
- `CONTEXT.md` 扩充 Client、ClientChannel、HUD、ClientTool 模型，明确 HUD 与客户端能力、场景状态之间的边界。
- 根 `README.md`、`DESIGN.md`、`docs/README.md`、`docs/LANDING_DEPLOYMENT.md` 与 `CONTRIBUTING.md` 更新为包含 `landing/` 官网源码的现状、检查命令和素材生成说明。
- 彻底移除独立设置/管理中心窗口 `managementWindow`、侧栏应用壳、Hash Router 和 `src/management-preload.js`；设置、宠物属性、宠物包、宠联网和局域网连接改为 HUD 内按需打开的独立 Shadow DOM 面板，统一通过 `window.pethopClient`（`invoke / snapshot / subscribe / on`）访问主进程能力。
- `CONTEXT.md` 增加 `HudPanel` 模型；`ui/` 生产产物改为自包含的 `ui-dist/hud-panels.js`（内联面板样式），由 `HudPanelHost` 挂载到同一个透明覆盖层。

### Fixed

- 局域网中继只向已完成 `hello` 的认证连接广播，并与其他实现一致地以 `1003 text-json-required` 拒绝二进制帧。
- 修复同一刷新窗口内素材切换时 `pet.pose` 的 `assetHash` 与内嵌 `asset` 不一致的问题，覆盖 Node 与 Cloudflare 中继。
- 退出或结束共享场景时清理对应场景的缓存姿态和主进程 `localPose`，避免迟到或重连客户端重放已结束会话的“游玩中”姿态。
- 修复断开后立即重连同一地址时复用 `CLOSING` socket 导致重连状态卡死的问题。
- 统一 Node 中继与 Cloudflare 的数值校验、互动字段白名单和状态大小限制，拒绝 `null`、空字符串和布尔值伪装成数字。

### Removed

- 彻底移除 Electron `Tray`、托盘图标、托盘菜单、托盘悬浮提示和托盘双击弹弓入口；相关应用操作迁移到 HUD 控制中心与统一客户端通道。关闭透明覆盖层或选择 HUD“退出”现在直接结束应用。
- 移除独立 `managementWindow`、`management-preload.js`、`ui/index.html`、`ui/src/App.svelte`、`ui/src/main.ts` 和 Hash Router；不再保留独立管理中心/设置窗口。
- 移除未获得再分发许可的“哆啦A梦”内置素材及其测试与文档引用，仅保留有授权的内置宠物。
- 移除“跳跃模式”和“滑雪大冒险”小游戏实现、菜单入口、键盘/指针游戏输入、相关 preload/IPC、`planck` 依赖、测试与文档；桌面仅保留宠物互动与房间联机。


[Unreleased]: https://github.com/joohw/pethop/tree/dev
