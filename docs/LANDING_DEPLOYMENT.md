# Landing deployment bootstrap

The desktop release channel is active. The landing deployment workflow is intentionally **manual-only** until the landing source currently stored on the other machine is copied into this repository as `landing/`.

Do not run `Deploy landing` before that sync. The workflow explicitly checks for `landing/Dockerfile` and will stop instead of replacing the existing VPS container with an empty or unrelated build.

## Already configured in `joohw/AngryOwlPet`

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

## Still required before the landing can deploy

GitHub does not allow reading an existing repository secret value back out. The existing ClovAPI repository shows the names of its deployment secrets, but not their values, and the local ClovAPI deployment config is not present in this checkout. Therefore these values have **not** been copied blindly:

| Required secret / variable | Purpose |
| --- | --- |
| `DOCKER_REGISTRY` | Registry host/namespace used for the landing image |
| `DOCKER_USERNAME` | Registry login user |
| `DOCKER_PASSWORD` | Registry login password/token |
| `SSH_USERNAME` | VPS SSH user |
| `SSH_PASSWORD` | VPS SSH password |
| `LANDING_HOST_PORT` (GitHub variable) | Unused loopback port for `angry-owl-pet-landing` on the VPS |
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
${DOCKER_REGISTRY}/angry-owl-pet-landing:<tag>
```

It then restarts one isolated container on the VPS:

```text
angry-owl-pet-landing
127.0.0.1:${LANDING_HOST_PORT}:3000
```

This keeps it separate from ClovAPI and other services. Nginx and the intended public hostname still need to be configured after the landing source and domain are known.

## Safe deployment sequence

1. Sync the actual landing source from the other machine into `landing/`.
2. Inspect its runtime, Dockerfile, environment variables, intended hostname, and nginx configuration.
3. Set the missing deployment secrets and port variable above.
4. Run the site build/tests locally or in CI.
5. Manually run **Deploy landing** from GitHub Actions.
6. Verify container health on `127.0.0.1:${LANDING_HOST_PORT}`, nginx routing, TLS, and the public hostname separately.
