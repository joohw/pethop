# Changelog

本文件记录面向用户和开发者的重要变更。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)。

日常开发提交先进入 `dev` 并记录在 `Unreleased` 下；只有从 `dev` 合并到 `main` 并打 `vX.Y.Z` 标签的发布才写入具体版本号。

## [Unreleased]

### Added

- 新增 `CONTEXT.md`、`DESIGN.md`、`CONTRIBUTING.md`、`CHANGELOG.md` 和完善后的 `docs/README.md`。

### Changed

- 文档统一按 `dev` 日常开发、`main` 主线发布的模型维护，并补充 PR 检查清单和文档索引。
- `npm run dev` 启动 Vite 与 Electron 子进程时移除继承的 `ELECTRON_RUN_AS_NODE`，避免 Electron 被误作 Node 运行。
- 统一领域模型：新增 `World` 显示拓扑与坐标抽象，将 `SceneCoordinator`/`GameRegistry`/`ScenePetRegistry`/`SceneAvatarBinding`/`RemoteScenePoseBuffer` 重命名为 `SceneRuntime`/`SceneRegistry`/`SceneCharacterRegistry`/`CharacterPoseBinding`/`RemoteCharacterPoseBuffer`，远程宠物表现层改为 `RemoteCharacterPresentationSystem`，并在 `CONTEXT.md` 中定义 World / Scene / Character / Pet / Actor / Replica / Presentation 的边界与代码映射。
- `README.md` 新增领域模型说明，明确 World / Scene / Character 是项目自有抽象，不依赖 Godot、Unity 或 Unreal 运行时；Godot 风格仅用于场景图节点命名与 v5 宠物包碰撞模型。

### Fixed

- 局域网中继只向已完成 `hello` 的认证连接广播，并与其他实现一致地以 `1003 text-json-required` 拒绝二进制帧。
- 修复同一刷新窗口内素材切换时 `pet.pose` 的 `assetHash` 与内嵌 `asset` 不一致的问题，覆盖 Node 与 Cloudflare 中继。
- 退出或结束共享场景时清理对应场景的缓存姿态和主进程 `localPose`，避免迟到或重连客户端重放已结束会话的“游玩中”姿态。
- 修复断开后立即重连同一地址时复用 `CLOSING` socket 导致重连状态卡死的问题。
- 统一 Node 中继与 Cloudflare 的数值校验、互动字段白名单和状态大小限制，拒绝 `null`、空字符串和布尔值伪装成数字。

### Removed

- 移除未获得再分发许可的“哆啦A梦”内置素材及其测试与文档引用，仅保留有授权的内置宠物。
- 移除“跳跃模式”和“滑雪大冒险”小游戏实现、菜单入口、键盘/指针游戏输入、相关 preload/IPC、`planck` 依赖、测试与文档；桌面仅保留宠物互动与房间联机。


[Unreleased]: https://github.com/joohw/pethop/tree/dev
