# 文档索引

本仓库文档分为设计约定、运行时协议、架构演进、服务端部署和开发流程五类。根目录 [README](../README.md) 负责项目能力与快速开始，专题细节以下列文档为准。

## 设计约定

- [设计说明](../DESIGN.md)：产品取舍、窗口边界、权威归属和共享世界模型。
- [场景上下文词汇表](../CONTEXT.md)：Scene、Authority、Replica、Presentation 等统一术语。
- [单权威场景流 ADR](adr/0001-single-authoritative-scene-stream.md)：同一场景只保留一个位置来源的决策记录。

## 状态与协议

- [宠物状态机](STATE_MACHINE.md)：状态枚举、状态组、转换来源、渲染及网络语义。
- [联网事件协议](NETWORK_PROTOCOL.md)：WebSocket v21 当前消息格式、校验、路由和限制。
- [游戏模式框架](GAME_FRAMEWORK.md)：独立游戏会话、Runner 实现和联机演进接口。

## 宠物包与数据格式

- [pethop 宠物包 v5](PET_PACKAGE_V5.md)：目录式动作、统一逻辑网格、方向派生、独立碰撞形状与 `collisionTrack`。
- [pethop 宠物包 v4](PET_PACKAGE_V4.md)：目录式独立帧、声明式状态转换和逐帧 ellipse/凸 polygon。
- [pethop 宠物包 v3](PET_PACKAGE_V3.md)：旧版 atlas 与一级动画清单协议。
- [宠物成长与属性规划](PET_PROGRESSION.md)：尚未开放的产品与数据模型设想。

## 架构与路线

- [架构](ARCHITECTURE.md)：当前 Electron/P2P、Cloudflare Petnet 与服务边界。
- [场景与宠物本体解耦开发计划](SCENE_DECOUPLING_PLAN.md)：Scene/Pet Core 目标边界、迁移阶段、场景包安全和多人复活模型。
- [产品与发行路线图](ROADMAP.md)：产品化、公网房间、Steamworks 集成和发售阶段。
- [TODO](TODO.md)：尚未实现的产品与技术事项。

## 服务端与部署

- [公网房间服务](EPHEMERAL_ROOM_SERVER.md)：Worker、Durable Object、R2、Workers Builds 自动发布、域名与 Cloudflare deployment 回滚。
- [落地页部署](LANDING_DEPLOYMENT.md)：Vinext Worker + Workers Static Assets 发布与域名切换说明。开源快照不包含 `landing/` 官网源码和生产部署配置。

## 开发流程

- [贡献指南](../CONTRIBUTING.md)：本地运行、`dev`/`main` 分支模型、提交前检查和 PR 约定。
- [更新日志](../CHANGELOG.md)：面向用户和开发者的重要变更记录。

阅读顺序建议：先看根目录 `README.md`，开发状态或协议功能时再分别阅读上述专题文档。Cloudflare 实现已经进入仓库，控制面已有基础限流与上传日配额；正式账号、反作弊、WebSocket 消息级防滥用和费用告警仍按各专题中标明的边界处理，文档中的其余“未来方案”不等同于主线已有能力。
