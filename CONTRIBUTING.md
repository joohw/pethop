# 贡献指南

感谢你愿意改进 PetHop。你不必先弄懂整个项目：一个能复现的问题、一个在高分屏上被挡住的按钮，或一段确实跑不通的文档，都可以是第一份贡献。

[设计说明](DESIGN.md) · [文档索引](docs/README.md) · [网络协议](docs/NETWORK_PROTOCOL.md) · [架构文档](docs/ARCHITECTURE.md)

如果已经知道怎么修，可以直接提小 PR。涉及联网协议、宠物包格式、场景规则变化，或者会改变现有用户习惯的功能，先开 [Issue](https://github.com/joohw/pethop/issues)。写清现在发生什么、你希望发生什么。一个具体的例子比一张长功能清单更好讨论。

安全漏洞或凭据泄露不要直接贴到公开 Issue，请通过 [GitHub Security Advisory](https://github.com/joohw/pethop/security/advisories/new) 私下联系维护者。

## 分支模型

仓库采用 `dev` 开发、`main` 发布的模型：

- `dev` 是日常开发主线，功能、修复、文档和素材更新以细粒度提交合入 `dev`。
- 从最新的 `dev` 创建分支，例如 `fix/relay-auth-broadcast`、`feat/pet-package-v6`，并向 `dev` 提交 PR。
- `main` 只保留经过验证的主线合并提交，不接受直接开发 PR；维护者使用 `--no-ff` 将 `dev` 合并到 `main`。
- 版本号、发布标签和发布说明只在 `main` 的发布整理中更新，普通贡献不用改 `package.json`、`package-lock.json` 版本或打标签。

提交尽量拆成可独立理解和回滚的小步，推荐使用 Conventional Commits 前缀：`fix`、`feat`、`docs`、`test`、`refactor`、`chore`。不要在同一提交里混入无关重构和格式化。

## 先跑起来

准备 Git、Node.js 22 和 npm。把你的 fork 克隆下来，在仓库根目录执行：

```sh
npm ci
npm start
```

先确认桌宠能出现，并能从 HUD 打开独立面板。改 HUD 面板时可用 `npm run dev`：它会先以 watch 模式构建 HUD 面板产物，再启动 Electron；面板或主进程代码改动后 Electron 会自动重启。这个命令还会等待宠联网控制面可用，默认指向官方服务；如果只想检查本地构建，可先跑 `npm run build:ui`，不用因为联网等待而重装依赖。启动时 `scripts/dev.mjs` 会主动移除继承的 `ELECTRON_RUN_AS_NODE`，避免 Electron 被当作 Node 运行。

如果只跑检查和测试，不启动 Electron，可以照 [CI 配置](.github/workflows/ci.yml) 使用 `npm ci --ignore-scripts`。

## 我该从哪里找？

| 你看到的问题 | 从这里开始 |
| --- | --- |
| HUD 面板的菜单、房间页或宠物列表不对 | [HUD 面板外壳](ui/src/PanelApp.tsx) 和 [面板客户端](ui/src/lib/panel-client.ts) |
| 官网首页、邀请页、下载入口或版本接口不对 | [官网源码](landing/README.md) 和 [落地页部署](docs/LANDING_DEPLOYMENT.md) |
| 透明窗口误挡鼠标，或者宠物移到另一块屏幕后错位 | [桌宠渲染入口](src/renderer.js) 和 [显示器坐标测试](test/screen-space.test.js) |
| 导入包后动作缺帧、锚点偏移 | [宠物包 v5](docs/PET_PACKAGE_V5.md) 和 [素材测试](test/pet-assets.test.js) |
| 串门、退房或断线重连时出现重复宠物 | [客户端](src/network-client.js)、[中继](src/network-relay.js)、[场景测试](test/scene-context.test.js) 和 [设计说明](DESIGN.md) |
| 消息格式、校验或中继行为 | [网络协议](docs/NETWORK_PROTOCOL.md) 和 [网络协议测试](test/network-discovery.test.js) |

例如，宠物在第二块屏上拖不动，先记录两块屏的排列和缩放，看看问题是只发生在桌面，还是进房后也发生。这样比从所有 Electron、Canvas 和 WebSocket 文件里同时找原因快。改到系统窗口和多屏行为时，自动测试能帮你锁住坐标算法，但不能替代在真实桌面上拖一次。

## 提交前，证明改动解决了原问题

代码改完，先跑这些命令，结果也会在三平台 CI 里检查：

```sh
npm run check
npm run check:unused
npm test
npm run build:ui
```

联网改动再跑 `npm run test:network`。改 Cloudflare 后端时，先用 `npm ci --prefix server/cloudflare` 安装那一部分的依赖，再跑：

```sh
npm run check:cloudflare
npm run test:cloudflare
```

改官网 `landing/` 时，先安装它自己的依赖（Node.js `>=22.13.0`），再跑：

```sh
npm ci --prefix landing
npm --prefix landing run check:cloudflare
```

它会执行 lint、渲染/路由测试（含一次 Vinext 构建）、`vinext check` 和 Wrangler dry-run。内置宠物素材或动作帧有变动时，用 `landing/scripts/generate-assets.py` 重新生成官网精灵图与 `landing/lib/pet-animations.json`，否则测试会报告与桌面宠物包不同步。官网 UI 与动画同样必须由人工在真实浏览器中验收，自动化测试不能替代。

若改了消息含义，在 PR 里写一句旧客户端会怎样，并一起更新 [协议文档](docs/NETWORK_PROTOCOL.md)、`scripts/mock-client.js` 和 `scripts/network-smoke.js`；别只说「兼容」。破坏兼容性的改动必须递增 `PROTOCOL_VERSION` 并说明旧版本的行为。

UI、透明窗口、拖拽或多屏问题，用受影响的系统实测，并记录平台与缩放。你不必有三台机器；没验的平台写「未测」，别用 CI 结果代替真机结论。所有 UI 都必须由人工在真实桌面环境验收，自动化 Agent 不负责代替人工判断视觉、动画或交互手感；Agent 的职责边界见 [AGENTS.md](AGENTS.md)。只改文档时，重走自己改过的步骤、点开链接即可，不必专门安装 Electron。

## PR 怎么写？

让审阅者能复现你的判断。比如：「副屏缩放 150% 时，点在宠物尾巴外也会挡住下面的窗口。修复后，同一位置能点到后面的窗口；点中宠物时仍能拖动。Windows 11 两屏实测，macOS 未测。」相比「优化了鼠标交互」，这就足够审阅。可见变化可以附一张图或短录屏，记得遮掉房间链接和个人信息。

一份 PR 尽量只解决一个问题，并在描述中填写：

- 目标分支是 `dev`，不是 `main`。
- 复现步骤、改动内容和未测平台。
- 已运行的检查命令及结果。
- 涉及协议、状态或宠物包时，列出同步更新的文档与测试。

普通贡献不用改版本号、打标签或碰生产发布。源代码遵循 [AGPL-3.0-only](LICENSE)；贡献图片或声音时请给出来源和允许再分发的依据，[现有素材说明](ASSET-NOTICE.md) 不会自动覆盖新素材。
