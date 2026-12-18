# Landing deployment

PetHop 官网位于 `landing/`，使用 Next.js 16、Vinext 和 Cloudflare Vite plugin。生产环境部署为独立的 `pethop-landing` Worker，并由 Workers Static Assets 提供构建产物；它不是 Cloudflare Pages 项目。

选择 Worker 而不是纯静态 Pages 的原因是站点包含服务端行为：`/join/{roomId}` 邀请页、`/api/latest-release`、`/download/windows`、`/download/macos` 以及 Vinext 图片处理都需要运行时路由。把它做成静态导出会丢失这些能力；改成 Pages Functions 只会增加第二套适配层。

## 与 Petnet 后端分开部署

官网和在线房间服务从同一 Git 仓库发布，但属于两个独立 Worker：

| 部署单元 | 源目录 | 域名 | 职责 |
| --- | --- | --- | --- |
| `pethop-landing` | `landing/` | `pet-hop.online` | 官网、邀请页、下载重定向、静态资源 |
| `pethop-backend` | `server/cloudflare/` | `api.pet-hop.online` | 登录、R2 素材 API、房间 API、Durable Object WebSocket |

不要把两者合并。官网更新不应发布或重启房间 Worker；后端协议更新也不应重发静态站点。仓库中的 `.openai/hosting.json` 是 Codex Sites 元数据，不代表该站点使用 Cloudflare Pages。

## 本地验证

使用 `landing/package-lock.json` 固定的依赖和 Wrangler 版本：

```sh
cd landing
npm ci
npm run lint
npm test
npm run check:compat
npm run check:cloudflare
```

- `check:compat` 运行 `vinext check`，报告 Next.js API 与 Vinext 的兼容性。
- `check:cloudflare` 依次运行 lint、带渲染断言的 Vinext build、兼容性检查，并对生成的 `dist/server/wrangler.json` 执行 `wrangler deploy --dry-run`。
- `deploy` 先构建，再用同一份生成配置执行真实 `wrangler deploy`。

`landing/wrangler.jsonc` 是源配置，声明 `pet-hop.online` custom domain、`nodejs_compat`、兼容日期和可观测性。不要直接编辑 `landing/dist/server/wrangler.json`；它是 Vinext 构建产物。

## Cloudflare Workers Builds 自动部署

生产 Worker `pethop-landing` 直接使用 Cloudflare 原生 [Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/) 连接 GitHub 仓库 `joohw/pethop`。只启用 `main` 生产分支并关闭 preview builds；构建根目录为 `/landing`，Build command 为 `npm run check:cloudflare`，Deploy command 为 `npx wrangler deploy --config dist/server/wrangler.json`。

Cloudflare 的 Git 集成负责构建身份，不需要在 GitHub 保存 `CLOUDFLARE_API_TOKEN` 或 `CLOUDFLARE_ACCOUNT_ID`。同一 Worker 不再保留 GitHub Actions 或 VPS 发布入口，避免一个提交出现多个生产写入方。当前仓库是 monorepo，默认监控 `main` 的所有变更；若以后配置 Build watch paths，必须同时覆盖 `landing/**` 以及它引用的任何仓库级共享文件。

## 下载与邀请契约

下载按钮使用稳定的同源 `/download/windows` 与 `/download/macos` 路径。Worker 读取 R2 的 `desktop/latest.txt` 标记，再重定向到对应的不可变版本产物，因此桌面发版不要求修改首页。

Release base 固定为现有 bucket 的生产 R2 custom domain：`https://assets.pet-hop.online/desktop`。第一次部署前必须把 `assets.pet-hop.online` 绑定到 `angry-owl-pet-releases` bucket，并确认 `desktop/latest.txt` 与不可变安装包可以公开读取；不再把受限的 `r2.dev` 开发端点当成生产 CDN。

同时把桌面发版使用的 GitHub variable `R2_PUBLIC_BASE_URL` 更新为 `https://assets.pet-hop.online`。它不控制 Landing Worker 的运行时路由，但可确保发版日志和运维链接与新资源域一致。

邀请链接固定为 `https://pet-hop.online/join/{roomId}`。页面先校验完整房间 ID，再尝试打开 `pethop://join?roomId=...`，并在未安装应用时保留下载入口。密码和连接票据不得进入邀请 URL。

## 生产域名与回滚

`landing/wrangler.jsonc` 把 `pet-hop.online` 声明为 custom domain，并关闭 `workers.dev`。`assets.pet-hop.online` 作为现有 R2 custom domain 提供安装包；`www.pet-hop.online` 当前不在配置中，如需启用应明确新增 Worker custom domain 或 Redirect Rule。

每次生产部署后验证首页、`/join/room_test`、`/api/latest-release`、两个下载路由和静态资源缓存。邀请页不应自动加入房间或泄露密码。代码回滚使用 Cloudflare 上一个 Worker deployment，或在 Git 中 revert 后推送 `main`；Landing 回滚与 `api.pet-hop.online` 的后端 deployment 相互独立，均不依赖 VPS。
