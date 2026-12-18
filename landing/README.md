# pethop landing

pethop 官网（`https://pet-hop.online`），使用 Next.js 16 App Router、Vinext 和 Cloudflare Vite plugin 构建，部署为独立的 `pethop-landing` Worker + Workers Static Assets。它与 `server/cloudflare/` 的 `pethop-backend`（`api.pet-hop.online`）互不耦合。

## 快速开始

需要 Node.js `>=22.13.0`。

```sh
npm ci
npm run dev
```

生产构建与本地验证：

```sh
npm run lint
npm test
npm run check:compat
npm run check:cloudflare
```

- `npm run build` 产出 `dist/client`（静态资源）与 `dist/server`（Worker 入口与生成的 `wrangler.json`）。
- `npm test` 先构建，再运行 `tests/rendered-html.test.mjs`：首页内容与元数据、邀请页与 404、下载重定向、`/api/latest-release`、内置宠物素材与桌面宠物包的一致性、自托管字体以及生成的 Worker 配置边界。
- `npm run check:cloudflare` 依次运行 lint、测试、Vinext 兼容检查和 `wrangler deploy --dry-run --config dist/server/wrangler.json`。
- `npm run smoke -- https://pet-hop.online` 在生产部署后验证首页、邀请页、版本接口、两个下载路由和部署标记。
- `npm run deploy` 构建并真实部署 Worker；通常由 Cloudflare Workers Builds 在 `main` 上自动执行，不需要手动运行。

`wrangler.jsonc` 是提交在仓库里的源配置，Vinext 构建时会把它合并进 `dist/server/wrangler.json`。不要直接编辑 `dist/` 下的生成文件。

## 路由

| 路由 | 类型 | 说明 |
| --- | --- | --- |
| `/` | 静态页面（SSR 渲染） | 首页：真实宠物帧动画展示、桌面互动、朋友串门流程、常见问题、下载入口 |
| `/join/{roomId}` | 动态页面 | 房间邀请页；只接受 `room_xxx` 格式的合法 ID，尝试打开 `pethop://join?roomId=...`，保留 Windows/macOS 下载入口，永远 `noindex` |
| `/download/windows`、`/download/macos` | Worker 路由 | 读取 `https://assets.pet-hop.online/desktop/latest.txt`，307 重定向到不可变的版本安装包；上游异常时返回 503，不猜测版本 |
| `/api/latest-release` | Route Handler | 返回 `{ "version": "vX.Y.Z" }`，上游异常返回 502 |
| `/_vinext/image` | Worker 路由 | Vinext 图片优化入口；当前页面全部使用普通 `<img>` 与 CSS 精灵图，不依赖 `IMAGES` binding |

邀请页只把校验后的 `roomId` 传给深链；密码和连接票据不会写进链接或页面。房间邀请不会自动加入，用户必须在 pethop 应用里确认。

## 目录

```text
app/
├── layout.tsx             根布局、站点元数据、JSON-LD
├── page.tsx               首页
├── not-found.tsx          404 页面
├── globals.css            设计系统与响应式样式
├── join/[roomId]/         房间邀请页
└── api/latest-release/    版本查询接口
components/                首页与邀请页组件（含 SpritePet 动画组件）
lib/
├── pets.ts                内置宠物动作展示数据
├── pet-animations.json    由桌面宠物包生成的帧数/fps 元数据
├── content.ts             常见问题文案
├── releases.ts            下载与版本标记契约
├── rooms.ts               房间 ID 校验与深链生成
├── site.ts / origin.ts    站点常量与请求域名解析
worker/index.ts            Cloudflare Worker 入口：部署标记、下载重定向
scripts/
├── generate-assets.py     从 assets/pets 生成精灵图、图标、OG 图与动画清单
└── smoke.mjs              生产部署冒烟脚本
tests/rendered-html.test.mjs
public/                    生成或复制的静态素材（精灵图、图标、OG 图、光标、自托管 Geist 字体）
```

## 宠物动画与素材

页面里所有宠物画面都来自应用实际内置的宠物包，没有另画的替代图：

- `assets/pets/default` → 橘团（`orange-owl`）
- `assets/pets/sparkle-mouse` → 闪闪鼠（`sparkle-mouse`）
- `assets/pets/delivery-penguin` → 闪送（`delivery-penguin`）

`public/pets/<pet>/<action>.webp` 是把对应动作的真实帧横向拼成的精灵图，`lib/pet-animations.json` 记录帧数、fps、播放方式和帧尺寸。`components/SpritePet.tsx` 用 CSS `steps()` 逐帧播放；`prefers-reduced-motion` 下停在第一帧。

桌面端内置宠物素材、动作 fps 或图标更新后，重新生成素材并提交结果：

```sh
python scripts/generate-assets.py
```

脚本需要 Python 3 与 Pillow（以及 Windows 上的微软雅黑字体用于生成 `og.png`）。它会重写 `public/pets/`、`public/cursors/`、`public/og.png`、站点图标和 `lib/pet-animations.json`。`npm test` 会检查生成结果是否仍与桌面宠物包一致，以及每张精灵图是否进入了构建产物，防止漂移。

字体是 `geist` npm 包（SIL OFL 1.1）里的 Geist / Geist Mono 可变字体，已复制到 `public/fonts/` 由站点自行托管，许可证见 `public/fonts/LICENSE-Geist.txt`；站点不向第三方字体域名发请求。

## 部署

生产 Worker `pethop-landing` 由 Cloudflare 原生 Workers Builds 连接 `joohw/pethop`：只启用 `main`，根目录 `/landing`，构建命令 `npm run check:cloudflare`，部署命令 `npx wrangler deploy --config dist/server/wrangler.json`。详细契约、域名与回滚步骤见 [`../docs/LANDING_DEPLOYMENT.md`](../docs/LANDING_DEPLOYMENT.md)。

界面视觉、动画手感与真实浏览器兼容性需要人工在桌面浏览器中验收；自动化测试只覆盖渲染结构、路由契约与构建产物边界。

首页设计见 [DESIGN.md](DESIGN.md)。[Landing 工作流](../.github/workflows/landing.yml) 自动构建官网，验证通过后可在对应运行记录中下载构建产物。
