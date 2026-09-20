# pethop landing

The public pethop website is a Vinext application deployed as the independent
`pethop-landing` Cloudflare Worker. Vinext serves the dynamic invitation,
release, and download routes; Workers Static Assets serves the built frontend.
It is intentionally separate from the Petnet room Worker.

## Prerequisites

- Node.js `>=22.13.0`

## Quick Start

```bash
npm ci
npm run dev
npm run build
```

`wrangler.jsonc` is the committed source configuration. Vinext merges it into
`dist/server/wrangler.json` during a build; deploy the generated configuration,
not the source file directly.

## Included Shape

- edit site code under `app/`
- `worker/index.ts` owns stable download redirects and image optimization
- `wrangler.jsonc` owns the Worker name, custom domain, asset binding, and logs
- `.openai/hosting.json` is retained only as Codex Sites project metadata
- `db/` and `examples/d1/` are inactive examples; production has no D1 binding

## Useful Commands

- `npm run dev`: start local development
- `npm run build`: verify the vinext build output
- `npm test`: build the site and verify its rendered pages, metadata, invite route, and release redirects
- `npm run check:compat`: check the app against Vinext's compatibility report
- `npm run check:cloudflare`: lint, build/test, check Vinext compatibility, and run a Wrangler deployment dry-run
- `npm run deploy`: build and deploy the `pethop-landing` Worker
- `npm run db:generate`: generate Drizzle migrations after schema changes

## Learn More

- [vinext Documentation](https://github.com/cloudflare/vinext)
- [Drizzle D1 Guide](https://orm.drizzle.team/docs/get-started/d1-new)
