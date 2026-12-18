# Room Service：Cloudflare 公网部署与 Node.js 兼容服务

本文说明宠联网的 Cloudflare 生产拓扑、部署切换与回滚边界，也保留 Node.js 兼容服务的本地运行方式。WebSocket 的逐字段定义以 [`NETWORK_PROTOCOL.md`](NETWORK_PROTOCOL.md) 为准；当前唯一可接受的线协议版本是 v21。

## 当前结论

| 问题 | 当前状态 |
| --- | --- |
| 仓库里是否有独立 Room Service | 有。`server/cloudflare/` 是生产目标；`server/main-server/` 与 `server/room-server/` 只保留为本地开发和协议互操作实现。 |
| 公网如何托管 | `api.pet-hop.online` 指向独立 Petnet Worker；每个 `roomId` 映射到一个 Durable Object，素材通过 R2 binding 读写。 |
| 桌面端是否依赖 Room Service 才能联机 | 否。局域网模式仍可通过每个 Electron 实例自带的 `17654` WebSocket 中继直接联机。 |
| Cloudflare 技术栈 | Worker HTTP 控制面、每房间一个 Durable Object、按 IP/用户/房间分片的 AbuseGuard Durable Object、Workers Rate Limiting binding、WebSocket Hibernation 与 R2。 |
| Node.js 服务是否删除 | 否。它继续提供 CommonJS、原生 `http`、`ws` 的协议互操作基线，但不参与 Cloudflare 自动生产部署。 |

## 两种联机模式

```mermaid
flowchart LR
  subgraph LAN["局域网模式"]
    A["Electron A\n本机中继 :17654"] <-->|"WebSocket 协议 v21"| B["Electron B\n本机中继 :17654"]
  end

  subgraph Petnet["宠联网房间模式"]
    C["Electron 客户端"] -->|"HTTPS 登录 / 素材 / 房间 API"| W["Petnet Worker\napi.pet-hop.online"]
    W -->|"R2 binding"| R2["Cloudflare R2"]
    W -->|"IP / 用户 / 房间配额"| AG["AbuseGuard Durable Objects"]
    W -->|"roomId"| NS["Room Durable Object namespace"]
    NS --> DO["一个 Room Durable Object"]
    C <-->|"WSS 协议 v21（仅素材引用）"| DO
  end
```

局域网模式中，每个应用同时具备监听端和连接端。UDP `17655` 用于发现，WebSocket `17654` 用于 `hello` 握手、宠物快照、公开姿态、互动和游戏事件。宠物所有者始终是本机权威端；中继只校验、缓存和转发，不模拟远程宠物的桌面物理。

宠联网模式中，桌面端先调用 API Worker 获取会话，把当前 v4 bundle 或兼容 v3 atlas 上传到 R2，再创建或加入临时房间。Worker 返回保持既有格式的绝对 `wss://` 地址；无密码房间返回裸地址，带密码房间额外返回短期票据。每个 `roomId` 稳定映射到一个隔离的 Durable Object，复用协议 v21，并通过 `room.frame` 批量下发高频状态。

`server/cloudflare/` 把 HTTP 控制面与 Durable Object 房间实现放在同一个部署包中，但官网不在这个 Worker。房间对象串行协调成员和事件；WebSocket Hibernation 允许实例在空闲时卸载，并从 WebSocket attachment 与 Durable Object storage 恢复必要状态。高频快照仍按 50 ms 窗口合并并实时广播，但普通状态只在最长约 2 秒的检查点写入 storage，避免按帧消耗 Durable Object 写入额度。素材变更、会话开始/加入/结束、checkpoint、authority 迁移与断开清理会立即持久化；无效消息和只转发的互动不触发写入。房间元数据、runtime 与素材索引使用三个独立 storage key，既避免状态帧反复重写房间配置，也把单值大小控制在 Durable Object 限制内。独立的 `AbuseGuard` 对象只协调控制面限额，不进入房间帧路径。R2 是素材存储，不承担房间消息队列。

`server/main-server/` 和 `server/room-server/` 仍分别提供默认 `17000`、`17001` 的 Node.js 兼容服务。它们使用内存房间目录和 `PetRelayServer`，仅用于本地联调与互操作测试；进程重启会丢失房间。它们没有生产部署入口，但仍必须保持客户端固定的 HTTP/WebSocket 契约。

## 计划与容量

生产环境按 Workers Paid 配置；不要把 Workers Free 当作密码房或长期容量方案。密码创建与校验保留现有 `scrypt` 格式和兼容性，其单次 CPU 开销可能超过 Free Worker 的 10 ms 上限。多人房间的入站 WebSocket 状态帧会持续计入 Durable Object 请求，SQLite storage 的检查点、alarm 和清理也会计入写入额度；免费额度只适合不触发密码路径的短期 staging，持续联机可能触顶后直接拒绝后续操作。上线后至少监控 Durable Object requests、duration、rows written、R2 operations/egress 和每房间消息率。WebSocket Hibernation 会让真正空闲的连接休眠，但活跃游戏本身仍会产生正常计算与消息费用。

## 应用内滥用保护

生产 Worker 对高成本控制面接口采用两层保护：Workers Rate Limiting binding 在当前 Cloudflare location 先快速削峰；SQLite `AbuseGuard` Durable Object 再按 HMAC 后的 IP、会话用户或房间分片，执行跨 isolate、跨地域仍然一致的硬限额。限流对象不会保存原始 IP、`userId` 或 `roomId`，窗口到期后由 alarm 删除状态。来源地址只读取 Cloudflare 写入的 `CF-Connecting-IP`，不会信任客户端可伪造的 `X-Forwarded-For`；本地环境缺少该头时统一进入 `unknown` 桶。

默认限额如下，分钟窗口与日窗口都是固定窗口，日窗口在 UTC 零点重置：

| 接口 | 维度 | 每分钟 | 每 UTC 日 |
| --- | --- | ---: | ---: |
| `POST /v1/auth/login` | IP | 30 | 500 次 |
| `POST /v1/rooms` | IP | 10 | 100 次 |
| `POST /v1/rooms` | 会话用户 | 10 | 30 次 |
| `POST /v1/rooms/{roomId}/connection-ticket` | IP、房间各自 | 30 | 各 500 次 |
| 素材查询、房间状态、删除密码 | IP；认证接口另加会话用户，房间接口另加房间 | 120 | IP 10,000 次、用户/房间各 5,000 次（按动作独立） |
| `/v1/rooms/{roomId}` WebSocket 升级 | IP、房间各自 | 120 | IP 10,000 次、房间 5,000 次 |
| `PUT /v1/assets/{sha256}` | IP | 20 | 100 次、512 MiB |
| `PUT /v1/assets/{sha256}` | 会话用户 | 20 | 40 次、128 MiB |

上传在读取和散列 body 前按经过格式检查的 `Content-Length` 预扣字节额度，实际读取长度必须与声明一致。错误哈希、重复对象或后续 R2 失败不会退还额度，避免通过无效请求免费消耗入口带宽和 CPU。普通限流返回 `429 {"error":"rate-limit-exceeded"}`，字节额度耗尽返回 `429 {"error":"daily-upload-quota-exceeded"}`，两者都带整数秒 `Retry-After`；权威限流 binding 或 storage 不可用时写接口 fail closed，返回 `503 {"error":"abuse-protection-unavailable"}`。

[Workers Rate Limiting binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) 本身按 location 计数且最终一致，所以只负责削峰，不能替代 `AbuseGuard` 的精确配额。反过来，应用内限流发生在 Worker 已被调用之后，被拒请求仍会消耗 Worker 请求额度，调用权威对象也会消耗 [Durable Object 请求/行写入额度](https://developers.cloudflare.com/durable-objects/platform/pricing/)；它能保护 R2、房间创建和密码 `scrypt`，但不能阻止以消耗套餐额度为目标的分布式攻击。多个权威维度按 IP、用户、房间的顺序独立预扣，并在第一个拒绝处停止；Durable Object 之间没有跨对象事务，因此后续维度拒绝时，已通过的前置维度仍会计为一次尝试。可再用 zone 的 WAF Rate Limiting Rule 优先保护 `connection-ticket`，并设置用量告警；这属于额外的边缘防御，不是正确执行日配额的前提。当前登录身份仍由设备自报，因此用户维度只是 IP 限额之外的辅助约束，正式账号系统上线后应改用服务端确认的账号 ID。

## 生命周期

- 桌面端通过控制面 `POST /v1/auth/login` 换取短期签名会话。
- 桌面端通过控制面 `PUT /v1/assets/{sha256}` 上传宠物素材对象；控制面校验大小、MIME 与内容哈希后写入 R2。进入房间后只同步内容寻址引用；Durable Object 在首次看到或切换引用时还会通过 R2 HEAD 确认对象存在，伪造或已不存在的引用不会进入房间资产清单。
- API Worker 的 `POST /v1/rooms` 创建房间元数据，并用 `roomId` 取得唯一 Durable Object stub。
- API 响应继续返回 `roomServerUrl` 和绝对 `websocketUrl`；两者均使用 `api.pet-hop.online`，桌面端无需了解 Durable Object。
- WebSocket 升级路由到该房间对象；无密码房间只校验 `roomId` 存在，带密码房间还必须校验合法票据。
- 每个房间最多容纳 16 个已完成 `hello` 的唯一 `petId`；另只保留少量尚未认证的连接余量，连接必须在 10 秒内发送合法 `hello`。满房允许已有 `petId` 重连；新连接完成认证后会用 `1008 connection-replaced` 关闭同一 `petId` 的旧连接，旧客户端不会继续自动重连。新成员在满房时会以 `1008 room-full` 断开。
- 从未加入的房间元数据默认在 5 分钟后注销；最后一个 WebSocket 连接关闭后，默认保留 3 分钟重连窗口。Cloudflare 实现使用 Durable Object alarm 管理这些时限，不保留常驻计时循环。
- Hibernation 后必须恢复 socket 身份、单调 `room.frame.seq`、成员最新状态、游戏 authority/checkpoint 和有限事件尾部；唤醒不能把序列号重置为 1。
- Durable Object 的持久化改善实例休眠和代码发布后的恢复，但不等于正式账号、无限期持久房间或跨版本自动数据迁移。

## Cloudflare 本地开发

Worker 使用自己的锁文件和 Wrangler 版本，不从仓库根目录隐式解析部署工具：

```sh
cd server/cloudflare
npm ci
npm run check
npm test
npm run deploy:dry-run
```

复制 `.dev.vars.example` 为不会提交的 `.dev.vars`，并为本地运行设置两个至少 32 字节的随机 secret：

- `CONTROL_SECRET`：登录会话签名。
- `ROOM_SECRET`：房间连接票据与房主凭据相关签名。

`wrangler.jsonc` 声明 `ROOMS`、`ABUSE_GUARDS` 两个 Durable Object namespace，五个按接口隔离的 Rate Limiting binding、`PET_ASSETS` R2 binding、公开素材 base 和生命周期/配额参数。Rate Limiting 的 `namespace_id` 必须在同一个 Cloudflare 账号内保持唯一；调整代码中的分钟硬限额时也要同步 binding 的 `simple.limit`。开发者应使用 `npm run dev` 启动本地 Worker；如果选择 remote binding，必须确认目标账号和 bucket，避免把测试素材写进生产资源。

## Cloudflare Workers Builds 自动部署

生产 Worker `pethop-backend` 直接使用 Cloudflare 原生 [Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/) 连接 GitHub 仓库 `joohw/pethop`。在该 Worker 的 Builds 设置中使用以下配置：

| 设置 | 值 |
| --- | --- |
| Production branch | `main` |
| Root directory | 仓库根目录相对路径 `/server/cloudflare`（控制台可能显示为 `server/cloudflare`） |
| Build command | `npm run check && npm test` |
| Deploy command | `npm run deploy` |

`main` 上的新提交通过检查后由 Workers Builds 直接运行 Wrangler 发布；不要再给同一个 Worker 配置第二套发布写入方。构建历史与失败日志以 Cloudflare Dashboard 中的 Builds 页面为准。仓库根检查、桌面端测试和 `npm run test:network` 仍应在合并到 `main` 前本地运行，因为这个 Worker 子目录构建只验证后端包。

如果启用 Build watch paths，至少同时包含 `server/cloudflare/**` 和共享依赖 `src/pet-asset-reference.js`；只监听 Worker 子目录会漏掉影响素材契约的共享代码变化。

`CONTROL_SECRET` 与 `ROOM_SECRET` 是 Worker **运行时** secrets，必须在 `pethop-backend` 的 Settings > Variables & Secrets 中设置，各自至少 32 字节；不要把它们只设置为 Workers Builds 的构建变量。`wrangler.jsonc` 的 `secrets.required` 只声明并校验这些名称，不把 secret 值写入仓库。轮换任一 secret 会让既有会话或房间票据失效，应当按有维护窗口的发布处理。

当前配置复用现有 R2 bucket `angry-owl-pet-releases`；桌面安装包使用 `desktop/` 前缀，宠物素材使用 `pet-assets/sha256/` 前缀。生产公开地址固定为 `https://assets.pet-hop.online`，首次上线前必须把该 hostname 作为 R2 custom domain 绑定到这个 bucket，并配置公开读取、CORS 与合适的缓存规则。部署后冒烟会上传一个小 PNG，再从公开 URL 拉回并核对 SHA-256；只出现 bucket 名称或 API 上传成功都不算资源面已就绪。

桌面发版 workflow 仍从 GitHub variable `R2_PUBLIC_BASE_URL` 生成发布日志；切换资源域时也把该值更新为 `https://assets.pet-hop.online`，避免运维输出继续指向旧公开地址。

## 自定义域切换

首次上线按以下顺序进行：

1. 在 Cloudflare 账号中确认 R2 bucket，把 `assets.pet-hop.online` 绑定为它的 R2 custom domain，并在 `pethop-backend` 的运行时 Variables & Secrets 中设置 `CONTROL_SECRET`、`ROOM_SECRET`。应用内已经对登录、房间控制面、素材读写和 WebSocket 升级实施 Rate Limiting binding + Durable Object 硬配额；上线前仍应设置用量告警，并可把 WAF Rate Limiting Rule 用于最昂贵的 `connection-ticket` 路径。先在本地或非生产分支完成测试与 dry-run；dry-run 只验证打包，不验证远端 binding 或真实连接。
2. 检查 `api.pet-hop.online` 是否已有 A/AAAA/CNAME、Pages custom domain 或其他 Worker route，记录现状用于回滚。当前源配置直接声明生产 custom domain，并没有可先行验证的 `workers.dev` 预览部署；如需预发布，另建 staging Worker 和域名，不要拿生产 Worker 名称覆盖测试。
3. 在维护窗口移除冲突映射，把现有 `pethop-backend` 连接到 `joohw/pethop`，按上一节设置生产分支、根目录、构建命令和部署命令。合并或推送已验证的提交到 `main` 后，Workers Builds 会让 Wrangler 创建/更新 Durable Object 资源并绑定 `api.pet-hop.online`；确认对应 build 与 deployment 均成功。
4. 从受控环境运行 `cd server/cloudflare && npm run smoke`，验证 `/healthz`、登录、素材上传与公开回读、密码错误拒绝与正确 ticket、v21 WebSocket `hello`、Durable Object 的 R2 HEAD 校验，以及素材向第二条 socket 的重放。随后再用真实桌面端创建/加入房间，确认 API 返回同域 `wss://api.pet-hop.online/v1/rooms/{roomId}`。桌面端已经固定使用这个 API 根地址，不需要因 DNS 切换发版。
5. 查看 WebSocket、DO storage、限流与 R2 指标，确认 custom domain 只由 `pethop-backend` 提供生产流量；不要配置第二个生产写入方。

Cloudflare 代码回滚可使用上一 Worker deployment，或 revert 对应 Git 提交后推送 `main`；两种方式都不会回滚 Durable Object storage 或 R2 对象。回滚部署会中断部分现有 WebSocket，客户端会按原有策略重连或重新获取票据。回滚前后都应重新跑创建、加入、密码房、素材和 authority 迁移冒烟。

## Node.js 兼容服务启动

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

Node.js 兼容服务只用于受控本地测试。裸 `http://<地址>:<端口>` / `ws://` 不得作为生产入口；生产始终使用 Cloudflare 提供的 `https://api.pet-hop.online` 与 `wss://` 房间地址。

## 历史备选：Go 房间节点

Go 适合承载独立的房间数据面：goroutine 与成熟的网络库便于管理大量长连接，单文件部署、较低的常驻内存和清晰的并发模型也适合横向扩容。不过，当前 Node.js MVP 的主要限制是单进程内存状态、身份信任、缺少限流和故障接管，而不是 JavaScript 本身已经成为性能瓶颈。因此推荐先用压测数据确定连接数、消息频率、广播扇出、内存和尾延迟目标，再决定迁移时间。

推荐的演进方式：

1. 保留控制面 HTTP 契约：`/v1/auth/login`、`/v1/rooms`、连接信息接口和 `/healthz` 的输入输出保持兼容。
2. 保留 WebSocket 协议 v21：Go 节点必须继续执行 `hello` 前置认证、R2 素材引用校验、`ownerId/petId` 绑定、状态 latest-wins、公共 `room.frame` 批量、`seq` 单调性、`eventId` 去重和消息大小限制。
3. 先只替换房间数据面：控制面可继续使用现有 Node.js 实现，并在节点池中同时调度 Node 与 Go 节点；客户端不需要感知节点语言。
4. 为 Go 节点增加一致的互操作测试：使用现有 Node 客户端测试创建、加入、房间隔离、乱序快照、恶意负载、断线清理和游戏事件环路去重。
5. 再引入共享基础设施：控制面目录和节点租约放入共享存储；限流、账号鉴权、指标、追踪、优雅下线和房间迁移应独立设计，不要依赖进程内 Map。

建议的 Go 代码边界可以是：

```text
cmd/room-server       进程入口、配置、优雅退出
internal/httpapi      创建房间、连接信息、健康检查
internal/ws           升级、读写泵、背压和大小限制
internal/protocol     协议 v21 解码与校验
internal/room         房间生命周期、广播、缓存与去重
internal/metrics      连接数、房间数、消息速率和延迟
```

不要把房间密码放入 WebSocket URL；带密码房间仍应由 HTTP 接口验证密码后签发短期、限定 `roomId` 的票据，无密码房间则直接返回裸路径。Go 节点也不应接管本机宠物物理，或把绝对桌面像素写入网络状态。

## Node.js 兼容实现的边界

旧的 VPS GitHub workflows 已删除；`main` 只有 Cloudflare Workers Builds 会发布公网后端。Node.js 控制面仍可在本机生成确定性内置素材、轮询本地房间节点并返回诊断指标，用于互操作测试和协议基线，但不再接受生产 DNS、SSH/registry secrets 或自动部署配置。它的内存目录与房间会随进程重启丢失，不能替代 Durable Objects。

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

Cloudflare `/healthz` 检查两个 runtime secret、房间/限流 Durable Object binding、五个 Rate Limiting binding、R2 binding 和合法 HTTPS 素材 base；任一项缺失时返回 `503` 与不含 secret 值的 `checks`，避免部署显示假健康。它不扫描所有房间；房间级连接、错误和延迟应从 Workers Logs、Traces 与 Durable Object 指标观察。Node.js 兼容房间节点仍返回活跃房间、等待首位成员的房间和 WebSocket 连接数量，并在 `performance` 中返回消息、字节、CPU、内存和事件循环指标；旧控制面还返回 `assetStorageConfigured`、`healthyRoomServerCount` 与 `roomServers` 节点状态数组。

## WebSocket 协议

客户端连接 HTTP API 返回的 WebSocket 路径，然后继续发送协议 v21 的 `hello`、`pet.snapshot`、`pet.pose`、`pet.interaction` 和 `game.event`。宠联网的 `asset` 只包含 R2 `assetId`、SHA-256、MIME 和动画 profile，房间协调器不接触图片字节。Cloudflare 中每个房间对应独立 Durable Object；Node.js 兼容实现对应独立 `PetRelayServer`。房间成员上限在 `hello` 同步处理期间检查。状态快照按 50 ms 窗口 latest-wins 合并，不带素材引用的快照和姿态组成一个公共 `room.frame`；可靠互动和游戏事件仍立即发送。Cloudflare 端对状态与游戏对象设置持久化字节上限，并只向已完成 `hello` 的 socket 广播；可替代的 `room.frame` 遇到慢客户端时允许丢帧，可靠事件不按该规则丢弃。

## 当前安全边界

- 登录接口当前信任本机已有设备身份，不校验账号密码；它只是后续正式登录的可替换 API 边界。
- 无密码房间是公开房间，知道有效 `roomId` 即可裸连；密码保护的是受保护房间的短期加入票据，不代表可信账号身份。
- `userId` 和 `petId` 仍由客户端在 `hello` 中声明；中继只保证后续消息与该连接声明一致。
- 登录、创建房间、密码票据和素材上传已经有应用内来源限流；分钟削峰按 Cloudflare location 计数，权威的次数与字节日配额由 `AbuseGuard` Durable Object 跨 isolate 协调。它们不会阻止请求先命中 Worker，也不能替代费用告警、边缘 WAF 或正式账号认证。
- 素材上传接口仍依赖当前的自声明设备会话。正式账号上线后应把用户配额绑定到可信账号，并增加宠物归属验证和恶意图片扫描。Cloudflare Worker 通过 R2 binding 访问 bucket，不使用或下发 S3 access key；本地 Node.js 兼容控制面如需测试 R2，access key 只能存在于本地服务端环境。
- 可信 LAN 的首次素材消息仍可传递受限 Data URL；公网 Cloudflare 房间只接受经过校验的 R2 内容寻址引用。

下一阶段应补充 WebSocket 已连接后的消息级限流、正式账号或管理凭据、滥用审计与自动告警；现有入口限流和 `assetId + sha256` 内容寻址契约继续保持兼容。
