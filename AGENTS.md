# AGENTS.md

本文件供在 pethop 仓库工作的 AI 编码代理使用。面向用户的产品介绍在 `README.md`，实现细节在 `docs/`。

## 仓库事实

- 技术栈：Electron 43、CommonJS、原生 Canvas、`ws`；没有 TypeScript、前端框架或构建转译层。
- 应用入口：`src/main.js`。
- 桌面状态机和物理由 `src/engine/scene/default.js` 作为 `default` 场景接入；状态编排暂由 `src/renderer.js` 提供，固定步长物理位于 `src/engine/scene/physics.js`，局部/世界/Canvas 坐标与 camera 位于 `src/engine/scene/canvas.js`，相对显示器坐标算法位于 `src/screen-space.js`。
- 联网实现集中在 `src/network-manager.js`，当前协议常量为 `PROTOCOL_VERSION = 8`。
- 游戏模式框架位于 `src/engine/game/runtime.js`，首个游戏位于 `src/game/runner.js`。
- renderer 以 `src/renderer.js` 为组合根；引擎代码统一位于 `src/engine/`：`scene/` 包含帧循环、camera、坐标、场景图和固定步长碰撞，`player/` 包含 sprite 与展示投影，`network/` 包含快照插值和多人回放，`game/` 包含通用游戏运行时和物理适配。Canvas 宠物表现位于 `src/pet-canvas-renderer.js`，远程副本缓存、展示空间切换和插值位于 `src/remote-pet-system.js`。不要把这些职责重新塞回组合根。
- 当前网络模型是可信局域网 P2P：每个应用同时可监听和连接 WebSocket。
- `docs/ARCHITECTURE.md` 后半部分包含未来中心房间服务设想，不代表已经实现。

## 修改原则

1. 保持 Electron 主进程、preload 和渲染进程边界。
   - 渲染进程不得直接访问 Node API。
   - 新的跨进程能力通过 preload 暴露最小 IPC 接口。
   - 不要开启 `nodeIntegration`，不要关闭 `contextIsolation`。
2. 宠物所有者保持权威。
   - 本机只模拟自己的宠物。
   - 远程快照只能影响远程副本；不要用本机碰撞直接回写远端位置。
3. 状态是弹弓视觉和远程动作的协议信号。
   - 不要添加独立弹弓坐标。
   - 修改 `State` 时同步状态标签、状态集合、转换逻辑、渲染分支、网络文档和自测。
4. 不要直接同步绝对桌面像素。
   - 保持显示器局部可移动区域 `u/v` 的唯一坐标语义，不携带独立坐标版本字段。
   - Electron 坐标使用 DIP，不要再按 `scaleFactor` 手动缩放。
   - 默认场景的显示器切换和网络位置必须相对于“显示器边界扣除全部姿态合并透明轮廓后的活动矩形”映射。允许覆盖 macOS Dock，不要改用 `workArea`，也不要只测量某一张姿态。
5. 网络变更必须兼容或显式升级协议。
   - 修改消息结构时同步 `scripts/mock-client.js`、`scripts/network-smoke.js` 和 `docs/NETWORK_PROTOCOL.md`。
   - 破坏兼容性的改动必须增加 `PROTOCOL_VERSION`，并说明旧版本行为。
   - 素材不应出现在每个高频快照中。
6. 把当前实现与未来规划分开描述。房间、密码、账号、中心服务器目前均未实现。
7. 每次提交一组新的 dev 修改时，递增 `package.json` 的 SemVer 补丁版本，并同步 `package-lock.json` 的根版本；同一组修改只递增一次。托盘显示的版本必须继续以 Electron 的 `app.getVersion()` 为唯一来源，不要另设版本常量。

## 关键不变量

- 网络消息外层类型只有当前文档记录的 `hello`、`pet.snapshot`、`pet.pose`、`room.frame`、`pet.remove`、`pet.interaction` 和 `game.event`。
- 入站连接必须先通过合法 `hello`，才能提交快照或互动。
- 服务端接受的快照必须满足 `ownerId === hello.userId` 且 `petId === hello.petId`。
- 快照 `seq` 单调增加；接收端不能让旧快照覆盖新快照。
- 互动动作白名单目前只有 `punch` 和 `heart`，并通过 `eventId` 去重。
- 游戏事件使用 `gameId + sessionId + actor + seq` 排序，并通过 `eventId` 做网络环路去重。
- 场景输入必须使用 `control + phase` 通用接口，并按 `petId` 进入 `ScenePetRegistry`；不要让传输层解释具体操作。
- 不要恢复字符串场景动作或 `game.input(action)` 运行时回退；不符合结构化输入协议的本地和远程事件必须拒绝。
- 场景公开动作通过 `scenePose + basePose + transform` 发布；不要把场景资源、Canvas 或绝对桌面像素放入 `pet.pose`。
- 动画图片归宠物包；`basePose` 只允许 pethop v3 的九个一级动画，场景通过 `scenePose + basePose + transform` 回退，不携带资源。
- 弹弓是 `default` 桌面场景中由用户显式启动的功能，不注册独立场景或游戏会话。弹射使用固定重力和固定恢复系数的标准弹道，所有屏幕边界均可反弹；碰撞后的合速度降到停止阈值时必须归零并结束弹跳，不得恢复随机飞行技能或预测轨迹。
- 自定义图片只作为图片解码，不执行脚本；保持格式和大小限制。
- 远程宠物首次映射到所选显示器，并在该显示器的可移动区域内按 `u/v` 投影。

## 推荐工作流

修改前先阅读与任务相关的文件：

- 状态或物理：`src/renderer.js`、`src/engine/scene/canvas.js`、`src/engine/scene/physics.js`、`docs/STATE_MACHINE.md`
- 网络协议：`src/network-manager.js`、`src/main.js` 的网络事件桥、`docs/NETWORK_PROTOCOL.md`
- 游戏模式：`src/engine/game/runtime.js`、具体游戏实现、`docs/GAME_FRAMEWORK.md`
- 宠物包：`src/main.js`、`examples/orange-owl.pet.json`
- 更新发布：`src/desktop-update.js`、`.github/workflows/`、`docs/LANDING_DEPLOYMENT.md`

修改后至少运行：

```sh
npm run check
npm test
npm run test:network
```

涉及 UI、动画、透明窗口、多屏或输入穿透时，还需要运行 `npm start` 人工验证。不要把启动时的 `window.__petDebug` 自测当成完整回归测试。

## 文档同步要求

- 状态新增、删除或语义变化：更新 `docs/STATE_MACHINE.md`。
- 线上消息格式、校验、路由或兼容性变化：更新 `docs/NETWORK_PROTOCOL.md`。
- 进程职责或部署模型变化：更新 `docs/ARCHITECTURE.md`。
- 游戏生命周期或事件契约变化：更新 `docs/GAME_FRAMEWORK.md`。
- 用户可见操作、安装方式或能力变化：更新 `README.md`。

## 当前已知技术债

- `State` 与网络校验没有共享定义，远端状态目前只校验为字符串。
- `sling-moving` 没有生产转换路径。
- `PetStateMachine.transition()` 只检查目标状态存在，不限制状态转换图。
- 协议对象没有 JSON Schema/Zod，字段校验不完整。
- 网络测试未覆盖乱序、恶意负载、断线重连和多入站转发。
