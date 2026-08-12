# Landing deployment

The PetHop landing source is in `landing/` and deployment is intentionally **manual-only**, independent from desktop releases. The workflow validates `landing/Dockerfile` before it builds or replaces the isolated VPS container.

## Already configured in `joohw/pethop`

The following GitHub Actions secrets were configured for the desktop release channel. Their values are intentionally not stored in this repository or displayed by GitHub.

| Name | Purpose |
| --- | --- |
| `R2_ACCOUNT_ID` | Cloudflare account for R2 publishing |
| `R2_ACCESS_KEY_ID` | R2 S3-compatible release publisher credential |
| `R2_SECRET_ACCESS_KEY` | R2 S3-compatible release publisher credential |
| `R2_BUCKET` | Release bucket: `angry-owl-pet-releases` |

The following GitHub Actions variable is configured:

| Name | Value / purpose |
| --- | --- |
| `R2_PUBLIC_BASE_URL` | Public R2 release base: `https://pub-6a2d895a3508474aa8f58e7d4f3fedf5.r2.dev` |
| `LANDING_SSH_HOST` | VPS origin: `47.74.32.108` |

The petnet control-plane workflow now reuses these R2 names and injects them into only the control-plane container. Pet atlases are stored under the content-addressed `pet-assets/sha256/` prefix; desktop releases remain under `desktop/`. For production traffic, set `R2_PUBLIC_BASE_URL` to an HTTPS custom domain attached to the bucket. Cloudflare documents `r2.dev` as a rate-limited development endpoint, while a custom domain enables CDN caching and traffic controls.

## Still required before the landing can deploy

GitHub does not allow reading an existing repository secret value back out. The existing ClovAPI repository shows the names of its deployment secrets, but not their values, and the local ClovAPI deployment config is not present in this checkout. Therefore these values have **not** been copied blindly:

| Required secret / variable | Purpose |
| --- | --- |
| `DOCKER_REGISTRY` | Registry host/namespace used for the landing image |
| `DOCKER_USERNAME` | Registry login user |
| `DOCKER_PASSWORD` | Registry login password/token |
| `SSH_USERNAME` | VPS SSH user |
| `SSH_PASSWORD` | VPS SSH password |
| `LANDING_HOST_PORT` (GitHub variable) | Unused loopback port for `pethop-landing` on the VPS |
| `LANDING_SSH_PORT` (optional GitHub variable) | SSH port; defaults to `22` |

## Expected landing contract

Once the other machine's landing source is synced, it should provide:

```text
landing/
  Dockerfile
  .dockerignore
  package.json              # if it is a Node/Next.js site
```

The workflow builds a `linux/amd64` image named:

```text
${DOCKER_REGISTRY}/pethop-landing:<tag>
```

The runtime image contains vinext's standalone output instead of the full
development dependency tree. On the VPS, image pulls have a bounded retry
policy, and unused images are retained for seven days so common layers can be
reused by the next deployment.

It then restarts one isolated container on the VPS:

```text
pethop-landing
${LANDING_HOST_PORT}:3000
```

This keeps it separate from ClovAPI and other services while exposing the selected high port directly. Nginx and the intended public hostname can be configured later if desired.

Landing download buttons use stable same-origin routes. Those routes read the
published R2 `desktop/latest.txt` marker and redirect to the matching immutable
Windows or macOS artifact, so a desktop release does not require editing the
landing page.

Room invitations use `https://pet-hop.online/join/{roomId}`. The landing validates
the room ID, attempts to open the installed app through `pethop://join?roomId=...`,
and keeps the stable Windows/macOS download routes visible when the protocol is
not registered. Passwords and connection tickets are never included in this URL.

## Safe deployment sequence

1. Sync the actual landing source from the other machine into `landing/`.
2. Inspect its runtime, Dockerfile, environment variables, intended hostname, and nginx configuration.
3. Set the missing deployment secrets and port variable above.
4. Run the site build/tests locally or in CI.
5. Manually run **Deploy landing** from GitHub Actions.
6. Verify the public `http://<VPS-IP>:${LANDING_HOST_PORT}` endpoint. Configure nginx/TLS and a domain separately if desired.
