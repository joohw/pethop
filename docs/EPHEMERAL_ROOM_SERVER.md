# Room Service：宠联网控制面与临时房间节点

本文是 Room Service 的独立文档，集中说明当前实现、联机数据流、部署边界，以及未来使用 Go 重写房间数据面的建议。局域网协议的逐字段定义仍以 [`NETWORK_PROTOCOL.md`](NETWORK_PROTOCOL.md) 为准。

## 当前结论

| 问题 | 当前状态 |
| --- | --- |
| 仓库里是否有独立 Room Service | 有。`server/main-server/` 是控制面，`server/room-server/` 是房间数据面。 |
| 是否已经存在可确认的公网房间服务器 | 有。桌面端通过 `https://api.pet-hop.online` 控制面发现房间节点；当前节点由控制面健康探测与调度，不由客户端静态配置。 |
| 桌面端是否依赖 Room Service 才能联机 | 否。局域网模式仍可通过每个 Electron 实例自带的 `17654` WebSocket 中继直接联机。 |
| 当前 Room Service 技术栈 | Node.js CommonJS、原生 `http`、`ws`，状态保存在单进程内存中。 |
| 是否适合用 Go | 适合，尤其适合高并发 WebSocket 房间数据面；但应保持 HTTP API 和协议 v8 兼容，按节点灰度替换，而不是同时重写客户端和协议。 |

## 两种联机模式

```mermaid
flowchart LR
  subgraph LAN["局域网模式"]
    A["Electron A\n本机中继 :17654"] <-->|"WebSocket 协议 v8"| B["Electron B\n本机中继 :17654"]
  end

  subgraph Petnet["宠联网房间模式"]
    C["Electron 客户端"] -->|"登录 / 素材上传 / 创建 / 加入"| CP["控制面 :17000"]
    CP -->|"atlas"| R2["Cloudflare R2"]
    CP -->|"分配低荷载节点"| RN["房间节点 :17001"]
    CP -->|"返回房间 wss 地址"| C
    C <-->|"WebSocket 协议 v8（仅素材引用）"| RN
  end
```

局域网模式中，每个应用同时具备监听端和连接端。UDP `17655` 用于发现，WebSocket `17654` 用于 `hello` 握手、宠物快照、公开姿态、互动和游戏事件。宠物所有者始终是本机权威端；中继只校验、缓存和转发，不模拟远程宠物的桌面物理。

宠联网模式中，桌面端先调用控制面获取会话，把当前 v4 bundle 或兼容 v3 atlas 上传到 R2，再创建或加入临时房间。控制面随后把具体房间节点的 WebSocket 地址交给客户端。无密码房间返回裸地址，带密码房间额外返回短期票据。高频实时消息直接流向房间节点，不经过控制面；每个 `roomId` 对应一个隔离的 `PetRelayServer`，复用协议 v8，并由中继通过 `room.frame` 批量下发高频状态。

`server/main-server/` 是宠联网主服务器控制面，负责登录、房间目录、节点状态采集和房间调度；`server/room-server/` 是可独立部署的房间节点，负责公开房间裸连、密码校验、受保护房间连接票据、实际 WebSocket 中继和荷载状态输出。两者当前都使用内存状态，用于验证分布式部署边界，不代表正式账号、持久房间或故障恢复已经实现。

控制面默认监听 `17000`，房间节点默认监听 `17001`，与每台桌面应用自带的局域网中继 `17654` 完全独立。`npm run dev` 只启动 Vite 和 Electron，默认连接线上控制面；需要本地联调时，应分别运行 `npm run server` 与 `npm run room-server`，并通过 `PETHOP_DEV_PETNET_CONTROL_URL` 指向本地控制面。生产环境同样独立部署这两个服务，不依赖 Electron 生命周期。

## 生命周期

- 桌面端通过控制面 `POST /v1/auth/login` 换取短期签名会话。
- 桌面端通过控制面 `PUT /v1/assets/{sha256}` 上传宠物素材对象；控制面校验大小、MIME 与内容哈希后写入 R2。进入房间后只同步内容寻址引用。
- 控制面 `POST /v1/rooms` 从节点池分配房间节点，再调用节点的房间 API。
- 控制面返回 `roomServerUrl` 和该节点的绝对 `websocketUrl`，实时消息不经过控制面。
- 首个完成 WebSocket 升级的客户端创建实际内存中继房间；无密码房间只校验 `roomId` 存在，带密码房间还必须校验合法票据。
- 每个房间最多容纳 16 个已完成 `hello` 的唯一 `petId`；满房允许已有 `petId` 重连，新成员会以 `1008 room-full` 断开，桌面端将其显示为终止错误且不自动重连。
- 从未加入的房间元数据默认在 5 分钟后注销。
- 最后一个 WebSocket 连接关闭后，默认保留 3 分钟重连窗口，再注销房间、密码哈希和房主凭据。可通过 `PETHOP_EMPTY_ROOM_TTL_MS` 调整，设为 `0` 可立即注销。
- 房间只保存在当前 Node.js 进程内；服务重启后全部消失。
- 控制面目录和房间节点均不使用 PostgreSQL、Redis、磁盘快照、leader 接管或断线恢复；仅宠物素材对象持久存储在 R2。

## 启动

```sh
PETHOP_ROOM_SECRET="replace-with-at-least-32-bytes" npm run room-server
PETHOP_CONTROL_SECRET="replace-with-at-least-32-bytes" npm run server
```

Windows PowerShell：

```powershell
$env:PETHOP_ROOM_SECRET = 'replace-with-at-least-32-bytes'
npm run room-server

$env:PETHOP_CONTROL_SECRET = 'replace-with-at-least-32-bytes'
npm run server
```

可选环境变量：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PETHOP_SERVER_HOST` | `0.0.0.0` | 控制面监听地址 |
| `PETHOP_SERVER_PORT` | `17000` | 控制面 HTTP 端口 |
| `PETHOP_CONTROL_SECRET` | 启动时随机生成 | 控制面登录会话签名密钥 |
| `PETHOP_SESSION_TTL_MS` | `86400000` | 登录会话有效期 |
| `PETHOP_ROOM_SERVER_URLS` | `http://127.0.0.1:17001` | 逗号分隔的房间节点池 |
| `PETHOP_NODE_POLL_INTERVAL_MS` | `5000` | 控制面采集房间节点状态的间隔毫秒数 |
| `PETHOP_R2_ACCOUNT_ID` | 无 | R2 account ID；也兼容 `R2_ACCOUNT_ID` |
| `PETHOP_R2_ACCESS_KEY_ID` | 无 | R2 S3 API access key；也兼容 `R2_ACCESS_KEY_ID` |
| `PETHOP_R2_SECRET_ACCESS_KEY` | 无 | R2 S3 API secret；也兼容 `R2_SECRET_ACCESS_KEY` |
| `PETHOP_R2_BUCKET` | 无 | 宠物素材对象所在 bucket；也兼容 `R2_BUCKET` |
| `PETHOP_R2_PUBLIC_BASE_URL` | 无 | 客户端下载素材的 HTTPS public/custom-domain base；也兼容 `R2_PUBLIC_BASE_URL` |
| `PETHOP_ROOM_SERVER_HOST` | `0.0.0.0` | 房间节点监听地址 |
| `PETHOP_ROOM_SERVER_PORT` | `17001` | 房间节点 HTTP/WS 端口 |
| `PETHOP_ROOM_SECRET` | 启动时随机生成 | 带密码房间的连接票据签名密钥 |
| `PETHOP_EMPTY_ROOM_TTL_MS` | `180000` | 最后一人离开后的空房重连窗口（毫秒） |
| `PETHOP_PENDING_ROOM_TTL_MS` | `300000` | 从未加入的房间元数据保留毫秒数 |
| `PETHOP_CONNECTION_TICKET_TTL_MS` | `300000` | 带密码房间的 WebSocket 连接票据有效期 |

无密码房间不签发连接票据，客户端直接复用裸地址重连。带密码房间的票据只限制 WebSocket 握手开始时间，不限制已建立连接的持续时间；自动重连时会通过房间节点或控制面重新签发。密码只保留在当前进程内存中。房间节点和桌面端使用双向 ping/pong 清理半断开连接。

生产控制面应在反向代理或云负载均衡器处终止 TLS，对外提供 `https://api.pet-hop.online`。当前房间节点暂不配置域名：控制面使用 `http://<房间公网 IPv4>:<端口>` 注册节点，并向桌面端返回对应的 `ws://` 房间地址。该方式不提供传输加密，只适合当前阶段的受控测试；以后为房间节点配置域名和证书时，应再升级为 `https://` / `wss://`。

## Go 实现建议

Go 适合承载独立的房间数据面：goroutine 与成熟的网络库便于管理大量长连接，单文件部署、较低的常驻内存和清晰的并发模型也适合横向扩容。不过，当前 Node.js MVP 的主要限制是单进程内存状态、身份信任、缺少限流和故障接管，而不是 JavaScript 本身已经成为性能瓶颈。因此推荐先用压测数据确定连接数、消息频率、广播扇出、内存和尾延迟目标，再决定迁移时间。

推荐的演进方式：

1. 保留控制面 HTTP 契约：`/v1/auth/login`、`/v1/rooms`、连接信息接口和 `/healthz` 的输入输出保持兼容。
2. 保留 WebSocket 协议 v8：Go 节点必须继续执行 `hello` 前置认证、R2 素材引用校验、`ownerId/petId` 绑定、状态 latest-wins、公共 `room.frame` 批量、`seq` 单调性、`eventId` 去重和消息大小限制。
3. 先只替换房间数据面：控制面可继续使用现有 Node.js 实现，并在节点池中同时调度 Node 与 Go 节点；客户端不需要感知节点语言。
4. 为 Go 节点增加一致的互操作测试：使用现有 Node 客户端测试创建、加入、房间隔离、乱序快照、恶意负载、断线清理和游戏事件环路去重。
5. 再引入共享基础设施：控制面目录和节点租约放入共享存储；限流、账号鉴权、指标、追踪、优雅下线和房间迁移应独立设计，不要依赖进程内 Map。

建议的 Go 代码边界可以是：

```text
cmd/room-server       进程入口、配置、优雅退出
internal/httpapi      创建房间、连接信息、健康检查
internal/ws           升级、读写泵、背压和大小限制
internal/protocol     协议 v8 解码与校验
internal/room         房间生命周期、广播、缓存与去重
internal/metrics      连接数、房间数、消息速率和延迟
```

不要把房间密码放入 WebSocket URL；带密码房间仍应由 HTTP 接口验证密码后签发短期、限定 `roomId` 的票据，无密码房间则直接返回裸路径。Go 节点也不应接管本机宠物物理，或把绝对桌面像素写入网络状态。

## GitHub Actions 分开部署

`.github/workflows/deploy-petnet-room.yml` 与 `.github/workflows/deploy-petnet-control.yml` 分别部署房间节点和控制面，可以使用同一台机器，也可以使用两台机器。两个 workflow 都会独立构建并推送同一个 `pethop-petnet` Linux 镜像，且只重启自己负责的容器。应先部署房间节点，再部署控制面；控制面只有成功访问并发现房间节点后才算部署完成。

控制面部署健康检查通过后，workflow 会运行 `npm run seed:built-in-assets`。脚本为四个内置宠物生成与桌面端完全相同的确定性 bundle，先按 hash 查询 R2，缺失时并行上传，已存在时直接复用；因此重复部署不会重复写入对象。

两个服务不再要求固定的 `PETHOP_CONTROL_SECRET` 或 `PETHOP_ROOM_SECRET`。未配置时，每个进程会在启动时生成安全随机密钥；由于当前登录会话、房间目录、房间和带密码房间连接票据本来就是纯内存状态，进程重启后这些状态都会失效。

两个 GitHub Environment 都需要配置相同名称的镜像仓库与 SSH Secrets；也可以把它们设为 Repository Secrets：

| Environment | Secret | 说明 |
| --- | --- | --- |
| `petnet-room` / `petnet-control` | `DOCKER_REGISTRY` | 镜像仓库主机 |
| `petnet-room` / `petnet-control` | `DOCKER_USERNAME` / `DOCKER_PASSWORD` | 镜像仓库凭据 |
| `petnet-room` / `petnet-control` | `SSH_USERNAME` / `SSH_PASSWORD` | 对应机器的 SSH 凭据 |

部署 Variables：

| Environment | Variable | 说明 |
| --- | --- | --- |
| `petnet-room` | `PETNET_ROOM_SSH_HOST` | 房间机器的 SSH 地址；通常也是公网 IPv4 或 DNS 名称 |
| `petnet-room` | `PETNET_ROOM_SSH_PORT` | 可选，默认 `22` |
| `petnet-room` | `PETNET_ROOM_HOST_PORT` | 可选，默认 `17001` |
| `petnet-control` | `PETNET_CONTROL_SSH_HOST` | 控制面机器的 SSH 地址 |
| `petnet-control` | `PETNET_CONTROL_SSH_PORT` | 可选，默认 `22` |
| `petnet-control` | `PETNET_CONTROL_HOST_PORT` | 可选，默认 `17000` |
| `petnet-room` / `petnet-control` | `PETNET_ROOM_PUBLIC_IP` | 房间节点的公网 IPv4；若 `PETNET_ROOM_SSH_HOST` 本身就是 IPv4，可省略 |
| `petnet-control` | `PETNET_ROOM_PUBLIC_PORT` | 可选，默认依次使用 `PETNET_ROOM_HOST_PORT`、`17001` |

如果两个 workflow 部署到同一台机器且 `PETNET_SSH_HOST` 是 IPv4，可以只设置这一个 Repository Variable。需要分开机器，或 SSH 地址使用域名时，应分别设置 `PETNET_ROOM_SSH_HOST`、`PETNET_CONTROL_SSH_HOST` 和纯 IPv4 的 `PETNET_ROOM_PUBLIC_IP`。

房间 workflow 将容器端口公开为 `0.0.0.0:${PETNET_ROOM_HOST_PORT}`，并从 GitHub Actions runner 直接请求 `http://${PETNET_ROOM_PUBLIC_IP}:${PETNET_ROOM_HOST_PORT}/healthz` 验证公网可达性。控制面按 `http://${PETNET_ROOM_PUBLIC_IP}:${PETNET_ROOM_PUBLIC_PORT}` 访问节点，并向客户端返回对应的 `ws://` 地址。因此房间机器的云安全组和防火墙必须开放房间端口，控制面机器与桌面客户端都必须能访问它。若启用 `PETNET_ROOM_STANDARD_PORT_PROXY=true`，公开端口改为 HTTP `80`，同时应设置 `PETNET_ROOM_PUBLIC_PORT=80`。

控制面启动时及之后每隔 5 秒拉取每个房间节点的 `/healthz`，记录 `roomCount`、`connectionCount` 和 `pendingRoomCount`。房间节点还输出累计消息/字节数、每秒速率、合帧与背压丢帧数、CPU、RSS/堆内存和事件循环延迟，供容量诊断；当前调度分数仍只使用房间、连接、待加入和并发创建预留。创建房间前会刷新一次状态，只在健康节点中选择荷载最低者；控制面 `/healthz` 会返回各节点最近一次状态及调度分数。

控制面仍在内存中保存 `roomId → roomServerUrl`。多个房间节点可以同时承载不同房间，但控制面重启会丢失目录，已分配节点故障时也不会自动迁移存量房间。后续应把目录与节点租约迁移到共享存储，并加入多控制面选主或无状态调度、房间重建和故障接管。客户端只依赖控制面 HTTP 地址和其返回的具体 WebSocket 地址，因此无需与部署演进绑定。

## HTTP API

### 登录

```http
POST /v1/auth/login
Content-Type: application/json

{"userId":"device identity","displayName":"Pet name"}
```

返回短期 `accessToken`。当前由设备自行声明身份，只建立登录协议边界；正式账号系统必须替换此验证逻辑。下列控制面房间接口均要求 `Authorization: Bearer {accessToken}`。

### 上传宠物素材

```http
PUT /v1/assets/{64位小写sha256}
Authorization: Bearer {accessToken}
Content-Type: image/png | image/jpeg | image/webp | application/zip

<素材二进制：v3 atlas 最大 2 MiB；v4 ZIP bundle 最大 10 MiB>
```

控制面重新计算 SHA-256，拒绝路径哈希不匹配的内容，并把对象写入 `pet-assets/sha256/{前两位}/{hash}.{ext}`。已存在对象通过 HEAD 复用；新对象设置 `Cache-Control: public, max-age=31536000, immutable`。响应返回 `hash`、`mimeType`、`assetId` 和 `publicBaseUrl`，不返回 R2 凭据。

### 创建房间

```http
POST /v1/rooms
Content-Type: application/json

{"password":"optional password"}
```

响应包含：

```json
{
  "roomId": "room_...",
  "ownerToken": "...",
  "hasPassword": false,
  "memberCount": 0,
  "maxMembers": 16,
  "full": false,
  "websocketPath": "/v1/rooms/room_...",
  "roomServerUrl": "https://room-node.example",
  "websocketUrl": "wss://room-node.example/v1/rooms/room_..."
}
```

密码可省略。创建与加入响应都会包含当时的 `memberCount`、固定为 `16` 的 `maxMembers` 和 `full`；这些字段是查询时快照，最终容量检查在 WebSocket `hello` 处理中完成。上例为无密码房间，因此响应不包含 `connectionTicket`；设置密码时，路径会附加 `?ticket=...`，同时返回 `connectionTicket`。密码只保存为随机盐的 scrypt 哈希；`ownerToken` 只在创建响应中返回，服务端保存其 SHA-256 摘要。

### 获取加入连接信息

```http
POST /v1/rooms/{roomId}/connection-ticket
Content-Type: application/json

{"password":"room password"}
```

无密码房间可发送空对象，返回不含 ticket 的裸 WebSocket 路径。带密码房间必须提交正确密码，响应才会包含约 5 分钟有效、仅限该房间的连接票据和 WebSocket 路径。明文密码不会进入 WebSocket URL。

房间节点的 WebSocket 握手会对不存在或已注销的房间返回 `404 Not Found`；房间存在但缺少有效连接票据时返回 `401 Unauthorized`。桌面端直连前还会校验完整房间 ID，首次握手失败后立即清理连接状态且不会进入自动重连。

### 查询房间容量

```http
GET /v1/rooms/{roomId}
Authorization: Bearer {accessToken}
```

控制面接口要求登录会话，并返回 `roomId`、`hasPassword`、`memberCount`、`maxMembers`、`full` 和 `roomServerUrl`。房间节点也提供同路径的内部查询接口，但不返回 `roomServerUrl`。成员数按已认证的唯一 `petId` 计算，不直接使用原始 WebSocket 连接数。

### 删除房间密码

```http
DELETE /v1/rooms/{roomId}/password
Authorization: Bearer {accessToken}
Content-Type: application/json

{"ownerToken":"room owner token"}
```

只有创建房间时获得的房主凭据可以删除密码。删除后，房间立即允许裸地址连接；此前签发的短期票据仍可作为同一公开路径的附加查询参数使用。

### 健康检查

```http
GET /healthz
```

房间节点返回活跃房间、等待首位成员的房间和 WebSocket 连接数量，并在 `performance` 中返回消息、字节、CPU、内存和事件循环指标。控制面还返回 `assetStorageConfigured`、`healthyRoomServerCount` 与 `roomServers` 节点状态数组，供部署探针和调度诊断使用。

## WebSocket 协议

客户端连接 HTTP API 返回的 WebSocket 路径，然后继续发送协议 v8 的 `hello`、`pet.snapshot`、`pet.pose`、`pet.interaction` 和 `game.event`。宠联网的 `asset` 只包含 R2 `assetId`、SHA-256、MIME 和动画 profile，房间节点不接触图片字节。每个房间内部使用独立的 `PetRelayServer`；房间成员上限在 `hello` 同步处理期间检查。状态快照按 50 ms 窗口 latest-wins 合并，不带素材引用的快照和姿态组成一个公共 `room.frame`；可靠互动和游戏事件仍立即发送。

## 当前安全边界

- 登录接口当前信任本机已有设备身份，不校验账号密码；它只是后续正式登录的可替换 API 边界。
- 无密码房间是公开房间，知道有效 `roomId` 即可裸连；密码保护的是受保护房间的短期加入票据，不代表可信账号身份。
- `userId` 和 `petId` 仍由客户端在 `hello` 中声明；中继只保证后续消息与该连接声明一致。
- 创建房间接口要求短期登录会话，但尚未做正式账号认证或来源限流，不应直接作为无限制公共服务暴露。
- 素材上传接口同样依赖当前的自声明设备会话，生产入口应增加账号鉴权、用户级速率/配额限制和恶意图片扫描。R2 access key 只存在于控制面容器，绝不下发到 Electron。
- 当前仍可在首次素材消息中传递受限 Data URL；对象存储资源面尚未接入。

下一阶段应增加创建接口限流、账号或管理凭据，以及对象存储的 `assetId + sha256 + version` 引用。
