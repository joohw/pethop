# AGENTS.md

本文件供在 AngryOwlPet 仓库工作的 AI 编码代理使用。面向用户的产品介绍在 `README.md`，实现细节在 `docs/`。

## 仓库事实

- 技术栈：Electron 43、CommonJS、原生 Canvas、`ws`；没有 TypeScript、前端框架或构建转译层。
- 应用入口：`src/main.js`。
- 宠物状态机、物理、坐标映射和渲染集中在 `src/renderer.js`。
- 联网实现集中在 `src/network-manager.js`，当前协议常量为 `PROTOCOL_VERSION = 2`。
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
   - 保持 `coordinateVersion: 2` 的显示器局部可移动区域 `u/v`。
   - Electron 坐标使用 DIP，不要再按 `scaleFactor` 手动缩放。
5. 网络变更必须兼容或显式升级协议。
   - 修改消息结构时同步 `scripts/mock-client.js`、`scripts/network-smoke.js` 和 `docs/NETWORK_PROTOCOL.md`。
   - 破坏兼容性的改动必须增加 `PROTOCOL_VERSION`，并说明旧版本行为。
   - 素材不应出现在每个高频快照中。
6. 把当前实现与未来规划分开描述。房间、密码、账号、中心服务器目前均未实现。

## 关键不变量

- 网络消息外层类型只有当前文档记录的 `hello`、`pet.snapshot`、`pet.remove` 和 `pet.interaction`。
- 入站连接必须先通过合法 `hello`，才能提交快照或互动。
- 服务端接受的快照必须满足 `ownerId === hello.userId` 且 `petId === hello.petId`。
- 快照 `seq` 单调增加；接收端不能让旧快照覆盖新快照。
- 互动动作白名单目前只有 `punch` 和 `heart`，并通过 `eventId` 去重。
- 自定义图片只作为图片解码，不执行脚本；保持格式和大小限制。
- 远程宠物首次映射到所选显示器，并在该显示器的可移动区域内按 `u/v` 投影。

## 推荐工作流

修改前先阅读与任务相关的文件：

- 状态或物理：`src/renderer.js`、`docs/STATE_MACHINE.md`
- 网络协议：`src/network-manager.js`、`src/main.js` 的网络事件桥、`docs/NETWORK_PROTOCOL.md`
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
- 用户可见操作、安装方式或能力变化：更新 `README.md`。

## 当前已知技术债

- `State` 与网络校验没有共享定义，远端状态目前只校验为字符串。
- `sling-moving` 没有生产转换路径。
- `PetStateMachine.transition()` 只检查目标状态存在，不限制状态转换图。
- 协议对象没有 JSON Schema/Zod，字段校验不完整。
- 网络测试未覆盖乱序、恶意负载、断线重连和多入站转发。
