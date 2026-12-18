# Landing deployment

pethop 官网位于 `landing/`，使用 Next.js 16 App Router、Vinext 和 Cloudflare Vite plugin。生产环境部署为独立的 `pethop-landing` Worker，并由 Workers Static Assets 提供构建产物；它不是 Cloudflare Pages 项目。

选择 Worker 而不是纯静态 Pages 的原因是站点包含服务端行为：`/join/{roomId}` 邀请页、`/api/latest-release`、`/download/windows`、`/download/macos` 以及 Vinext 的运行时入口都需要运行时路由。把它做成静态导出会丢失这些能力；改成 Pages Functions 只会增加第二套适配层。

## 与 Petnet 后端分开部署

官网和在线房间服务从同一 Git 仓库发布，但属于两个独立 Worker：

| 部署单元 | 源目录 | 域名 | 职责 |
| --- | --- | --- | --- |
| `pethop-landing` | `landing/` | `pet-hop.online` | 官网首页、邀请页、404、版本查询、下载重定向、静态资源 |
| `pethop-backend` | `server/cloudflare/` | `api.pet-hop.online` | 登录、R2 素材 API、房间 API、Durable Object WebSocket |

不要把两者合并。官网更新不应发布或重启房间 Worker；后端协议更新也不应重发静态站点。生成的 `landing/dist/server/wrangler.json` 不包含任何 D1、R2、KV、Durable Object、队列或指向 `api.pet-hop.online` / `pethop-backend` 的配置，自动化测试会守住这条边界。

## 本地验证

需要 Node.js `>=22.13.0`，使用 `landing/package-lock.json` 固定的依赖和 Wrangler 版本：

```sh
cd landing
npm ci
npm run lint
npm test
npm run check:compat
npm run check:cloudflare
```

- `npm run dev` 启动 Vinext 本地开发服务器，检查页面时优先使用真实桌面浏览器。
- `npm run build` 产出 `dist/client`（静态资源）与 `dist/server`（Worker 入口与生成的 `wrangler.json`）。
- `npm test` 先构建，再运行 `tests/rendered-html.test.mjs`：首页 SSR 内容与元数据、房间邀请页与 404、`noindex`、下载 307 重定向与失败关闭、`/api/latest-release`、精灵图与桌面宠物包的同步、构建资源完整性，以及生成的 Worker 配置边界。
- `npm run check:compat` 运行 `vinext check`，报告 Next.js API 与 Vinext 的兼容性。
- `npm run check:cloudflare` 依次运行 lint、`npm test`、`npm run check:compat`，并对生成的 `dist/server/wrangler.json` 执行 `wrangler deploy --dry-run`。
- `npm run smoke -- https://pet-hop.online` 在生产部署后检查首页、合法/非法邀请页、版本接口、两个下载路由和部署标记。
- `npm run deploy` 构建后真实部署 `pethop-landing`；通常由 Workers Builds 自动执行，不建议手动运行。

`landing/wrangler.jsonc` 是源配置，声明 `pet-hop.online` custom domain、`workers_dev: false`、`ASSETS` binding、`nodejs_compat`、兼容日期和可观测性。不要直接编辑 `landing/dist/server/wrangler.json`；它是 Vinext 构建产物。

## 页面、下载与邀请契约

### 首页 `/`

主站首页是服务端渲染的静态内容，包含：真实内置宠物帧动画展示（橘团、闪闪鼠、闪送，切换宠物与动作）、桌面互动、朋友串门流程、宠物包/更新/局域网说明、常见问题、Windows 与 macOS 下载入口、站点图标与 Open Graph / Twitter 元数据、JSON-LD 和 canonical URL。

站点不依赖第三方字体或图片域名：Geist / Geist Mono 可变字体和全部光标、宠物精灵图、图标、`og.png` 都从同源静态资源提供。页面不包含任何 `next/image` 用法；`/_vinext/image` 仅保留为 Vinext 运行时入口，不需要 `IMAGES` binding。

### 房间邀请页 `/join/{roomId}`

邀请链接固定为 `https://pet-hop.online/join/{roomId}`，`roomId` 必须匹配 `^room_[A-Za-z0-9_-]{20,64}$`（与桌面端 `src/petnet-client.js` 的 `normalizeRoomId`、后端 `server/cloudflare/src/index.mjs` 一致）。非法或不完整的 ID 返回 404 页面，页面始终带 `noindex`，不会渲染邀请卡片或深链。

合法邀请页先校验房间 ID，再尝试打开 `pethop://join?roomId=...`，1600 ms 内没有离开页面时提示用户再次点击，并始终保留下载 Windows/macOS 的入口。页面只把校验后的 `roomId` 放进深链和页面内容；URL 查询串里的密码或票据不会写入任何链接或可见文本，密码房的密码必须由用户在应用内输入。邀请页不会自动加入房间，用户必须在 pethop 中确认。邀请页不输出 canonical，避免被搜索索引。

### 版本查询 `/api/latest-release`

Route Handler 读取 `https://assets.pet-hop.online/desktop/latest.txt`（`cache: "no-store"`，5 秒超时），只接受去掉首尾空白后形如 `vX.Y.Z` 的标签，成功返回 `{ "version": "vX.Y.Z" }` 与 `Cache-Control: no-store, max-age=0`。上游非 2xx、网络错误或标记不合法时返回 502 `{ "error": "Latest release is unavailable." }`，不猜测版本。

### 下载路由 `/download/windows`、`/download/macos`

下载按钮使用稳定的同源路径。Worker 每次请求读取 R2 的 `desktop/latest.txt` 标记，再 307 重定向到对应的不可变版本产物：

- Windows：`https://assets.pet-hop.online/desktop/{tag}/pethop-{version}-setup.exe`
- macOS：`https://assets.pet-hop.online/desktop/{tag}/pethop-{version}-universal.dmg`

因此桌面发版不要求重新部署首页。尾随斜杠会被归一化；上游不可用或标记非法时返回 503 纯文本“下载服务暂时不可用，请稍后重试。”，不返回过期或猜测的版本。所有 Worker 响应都带 `x-pethop-deployment: cloudflare-worker-v1` 标记，供回滚和冒烟识别。

Release base 固定为现有 bucket 的生产 R2 custom domain：`https://assets.pet-hop.online/desktop`。第一次部署前必须把 `assets.pet-hop.online` 绑定到 `angry-owl-pet-releases` bucket，并确认 `desktop/latest.txt` 与不可变安装包可以公开读取；不再把受限的 `r2.dev` 开发端点当成生产 CDN。同时把桌面发版使用的 GitHub variable `R2_PUBLIC_BASE_URL` 保持为 `https://assets.pet-hop.online`。

## 宠物素材与字体

官网中的所有宠物画面都来自桌面应用实际内置的宠物包，不使用概念图或另画的替代图：

- `assets/pets/default` → 橘团（`orange-owl`）
- `assets/pets/sparkle-mouse` → 闪闪鼠（`sparkle-mouse`）
- `assets/pets/delivery-penguin` → 闪送（`delivery-penguin`）

`landing/scripts/generate-assets.py`（Python 3 + Pillow；在 Windows 上用微软雅黑字体绘制 `og.png`）读取这些宠物包、`assets/app-icon.png` 和 `assets/cursors/`，生成并提交：

- `landing/public/pets/<pet>/<action>.webp`：真实帧横向拼接的精灵图；
- `landing/lib/pet-animations.json`：每个动作的帧数、fps、播放方式与帧尺寸；
- `landing/public/cursors/`：桌面互动使用的手型光标；
- `landing/public/og.png`、`app-icon.png`、`icon-192.png`、`apple-touch-icon.png`、`favicon-32.png`、`favicon.ico`。

`landing/components/SpritePet.tsx` 用 CSS `steps()` 按清单播放精灵图；`prefers-reduced-motion` 下停在第一帧。桌面内置宠物素材、动作 fps 或应用图标更新后，必须重新运行生成脚本并提交结果。`npm test` 会读取 `landing/lib/pet-animations.json` 与上级目录的宠物包清单比对，并检查每张精灵图和静态资源是否进入构建产物；不同步时官网构建会失败，提醒在同一个 PR 更新官网素材。

字体来自 `geist` npm 包（SIL OFL 1.1）中的 Geist / Geist Mono 可变字体，已复制到 `landing/public/fonts/` 自托管，许可证在 `landing/public/fonts/LICENSE-Geist.txt`。站点不向 Google Fonts 等第三方字体域名发请求。

## Cloudflare Workers Builds 自动部署

生产 Worker `pethop-landing` 直接使用 Cloudflare 原生 [Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/) 连接 GitHub 仓库 `joohw/pethop`。只启用 `main` 生产分支并关闭 preview builds；构建根目录为 `/landing`，Build command 为 `npm run check:cloudflare`，Deploy command 为 `npx wrangler deploy --config dist/server/wrangler.json`。

Cloudflare 的 Git 集成负责构建身份，不需要在 GitHub 保存 `CLOUDFLARE_API_TOKEN` 或 `CLOUDFLARE_ACCOUNT_ID`。同一 Worker 不再保留 GitHub Actions 或 VPS 发布入口，避免一个提交出现多个生产写入方。当前仓库是 monorepo，默认监控 `main` 的所有变更；若以后配置 Build watch paths，必须同时覆盖 `landing/**` 以及它引用的任何仓库级共享文件（`assets/pets/**`、`assets/cursors/**`、`assets/app-icon.png` 会被 `npm test` 读取用于同步检查）。

[Landing 工作流](../.github/workflows/landing.yml) 在 dev、main 推送和 PR 涉及官网、关联素材或工作流时自动运行，也支持手动触发。它执行 npm ci 和 npm run check:cloudflare，成功后将 landing/dist 作为带提交 SHA 的构建产物保存 14 天。生产发布仍由 Cloudflare Workers Builds 处理。


## 生产域名与回滚

`landing/wrangler.jsonc` 把 `pet-hop.online` 声明为 custom domain，并关闭 `workers.dev`。`assets.pet-hop.online` 作为现有 R2 custom domain 提供安装包；`www.pet-hop.online` 当前不在配置中，如需启用应明确新增 Worker custom domain 或 Redirect Rule。

每次生产部署后运行冒烟脚本并人工抽查：

```sh
cd landing
npm run smoke -- https://pet-hop.online
```

自动冒烟覆盖首页、合法邀请页（示例 ID `room_0123456789abcdefghij`）、非法邀请 404、`/api/latest-release`、两个下载路由、部署标记，以及邀请页不泄露凭据参数、不自动加入。人工再检查真实浏览器中的桌面与手机宽度布局、宠物动画播放、`prefers-reduced-motion`、下载按钮的 307 跳转目标、邀请链接唤起应用，以及静态资源缓存头。`/join/room_test` 这类短 ID 是非法邀请，应当返回 404，不应作为有效邀请样例。

代码回滚使用 Cloudflare 上一个 Worker deployment，或在 Git 中 revert 后推送 `main`；Landing 回滚与 `api.pet-hop.online` 的后端 deployment 相互独立，均不依赖 VPS。
