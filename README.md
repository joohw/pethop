# 愤怒小橙鸟桌宠（AngryOwlPet）

一个运行在 Windows 10/11 和 macOS 上的 Electron 桌面宠物。它支持拖拽、弹弓发射、屏幕边缘与宠物间碰撞、自定义宠物图片，以及可信局域网内的多宠物互动。

> 当前 `main` 的联网方式是每个客户端同时充当 WebSocket 服务端和客户端，不是中心化房间服务器。房间、密码、加入房间和公网身份认证仍属于后续演进方向。

## 当前能力

- 透明桌面覆盖层，支持多显示器和系统缩放。
- 显式有限状态机驱动待机、爬行、拖拽、瞄准、飞行、碰撞、落地、被锤和爱心反应。
- 弹弓是由状态派生的视觉，不是独立的可同步对象。
- 本机宠物拥有自己的模拟权；远程宠物按约 100 ms 的快照插值显示。
- 宠物间使用椭圆近似刚体碰撞；远程宠物的位置不会被本机直接改写。
- 支持 PNG、JPEG、WebP 和 `.pet.json` 宠物包。
- 内置 WebSocket 协议 v2，可同步宠物素材、状态、方向、速度和显示器局部归一化坐标。
- 远程互动目前只有 `punch` 和 `heart`。
- 桌面安装版支持检查、校验并安装更新。

## 快速开始

需要 Node.js 20+。首次运行：

```sh
npm install
npm start
```

常用检查：

```sh
npm run check
npm test
npm run test:network
```

启动应用后：

- 左键拖动宠物：自由移动。
- 托盘菜单或右键菜单选择“进入弹射状态”，然后向后拖动并松开：发射。
- 右键远程宠物：选择“锤一下”或“送爱心”。
- 托盘菜单“桌宠网络…”：查看监听地址、修改端口或连接另一台电脑。

默认监听 `0.0.0.0:17654`。联网功能目前只适合可信局域网，不要直接把端口暴露到公网。

## 自定义宠物

从托盘菜单选择“选择宠物包或图片…”，可以直接选择图片，也可以选择：

```json
{
  "version": 1,
  "name": "我的宠物",
  "pet": {
    "image": "./pet.png"
  }
}
```

图片路径相对于清单文件。单张图片上限为 850 KB；网络接收端只接受 PNG、JPEG 或 WebP Data URL，并限制编码后的长度。示例见 [`examples/orange-owl.pet.json`](examples/orange-owl.pet.json)。

## 当前联网模型

```text
渲染进程 PetStateMachine
        │  每 100 ms 发送本机快照
        ▼
Electron IPC
        ▼
主进程 PetNetworkManager
        ├── WebSocket Server（接受入站连接）
        └── WebSocket Client（连接其他桌宠）
```

连接建立后先发送 `hello`，随后交换 `pet.snapshot`。互动通过 `pet.interaction` 发送，断开后由主机发送 `pet.remove`。宠物所有者负责本机物理和状态机，接收端只映射坐标、插值和渲染。

协议不包含房间、房间密码或玩家提交的完整角色属性。未来引入中心房间服务时，应把开房/加入等领域命令与 WebSocket、HTTP 等传输适配器分离，并由服务端验证密码和宠物归属。

## 项目结构

```text
src/
├── main.js              Electron 生命周期、窗口、托盘、IPC、宠物包
├── renderer.js          宠物状态机、物理、坐标映射和 Canvas 渲染
├── network-manager.js   WebSocket v2 的服务端、客户端、路由和校验
├── preload.js           桌宠覆盖层的安全 IPC 桥
└── network-*            网络面板及其 IPC 桥
scripts/
├── mock-client.js       协议 v2 模拟客户端
└── network-smoke.js     两个网络管理器的端到端冒烟测试
test/                    Node 测试
docs/                    架构、状态机、协议和发布文档
```

## 文档

- [`docs/STATE_MACHINE.md`](docs/STATE_MACHINE.md)：22 个宠物状态、转换条件和副作用。
- [`docs/NETWORK_PROTOCOL.md`](docs/NETWORK_PROTOCOL.md)：当前实际实现的 WebSocket v2 消息与处理规则。
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)：当前对等架构与未来中心房间服务方向。
- [`docs/LANDING_DEPLOYMENT.md`](docs/LANDING_DEPLOYMENT.md)：落地页部署说明。
- [`AGENTS.md`](AGENTS.md)：供 AI 编码代理使用的仓库约束和验证清单。

## 构建与发布

```sh
# Windows x64 NSIS
npm run dist:win

# macOS Universal DMG 和 ZIP
npm run dist:mac
```

发布流程以 `package.json` 的版本为准。推送匹配的 `vX.Y.Z` tag 后，GitHub Actions 构建 Windows 和 macOS 安装包并上传。未使用 Apple Developer 证书签名和公证的本地 macOS 构建可能被 Gatekeeper 拦截。

## 已知边界

- 无账号认证、TLS 强制、访问控制、NAT 穿透、房间和反作弊。
- 协议解析是手写的宽松运行时校验，尚无共享 JSON Schema。
- 接收端目前只验证 `state` 是字符串，没有验证它属于状态机枚举。
- `sling-moving` 已定义并可渲染，但当前代码没有进入该状态的生产转换。
- 自动测试覆盖网络冒烟和更新逻辑；状态机/物理主要依赖启动时自测。
