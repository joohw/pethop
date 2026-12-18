# 文档索引

- [pethop 宠物包 v4](PET_PACKAGE_V4.md)：目录式独立帧、声明式状态转换和逐帧 ellipse/凸 polygon；兼容 v3 atlas。
- [pethop 宠物包 v3](PET_PACKAGE_V3.md)：旧版 atlas 与一级动画清单协议。

- [宠物状态机](STATE_MACHINE.md)：状态枚举、状态组、转换来源、渲染及网络语义。
- [联网事件协议](NETWORK_PROTOCOL.md)：WebSocket v21 当前消息格式、校验、路由和限制。
- [游戏模式框架](GAME_FRAMEWORK.md)：独立游戏会话、Runner 实现和联机演进接口。
- [场景与宠物本体解耦开发计划](SCENE_DECOUPLING_PLAN.md)：Scene/Pet Core 目标边界、迁移阶段、场景包安全和多人复活模型。
- [架构](ARCHITECTURE.md)：当前 Electron/P2P、Cloudflare Petnet 与独立官网部署边界。
- [公网房间服务](EPHEMERAL_ROOM_SERVER.md)：Worker、Durable Object、R2、Workers Builds 自动发布、域名与 Cloudflare deployment 回滚。
- [产品与发行路线图](ROADMAP.md)：pethop 产品化、公网房间、Steamworks 集成和 Steam 发售阶段。
- [落地页部署](LANDING_DEPLOYMENT.md)：Vinext Worker + Workers Static Assets 发布与域名切换。

阅读顺序建议：先看根目录 `README.md`，开发状态或协议功能时再分别阅读上述专题文档。Cloudflare 实现已经进入仓库，控制面已有基础限流与上传日配额；正式账号、反作弊、WebSocket 消息级防滥用和费用告警仍按各专题中标明的边界处理，文档中的其余“未来方案”不等同于主线已有能力。
