# Cloudflare Containers deployment

APInexGate is a Node.js 22 + Fastify + SQLite application. It does not run in the Workers isolate runtime, so production on Cloudflare uses **Containers**: a Worker fronts one Durable Object, and that object runs a single container instance of this repository.

This path is for a `workers.dev` hostname or a later custom domain. The Linux VPS recipe in [DEPLOYMENT.md](./DEPLOYMENT.md) remains the persistent-disk reference design.

## What gets deployed

```text
Internet HTTPS
    |
  Worker apinex-gate
    |
  Durable Object GatewayContainer  (one named instance)
    |
  Container: Node 22, Fastify, SQLite at /data/gateway.sqlite
```

- The container serves both the API (`/api`, `/v1`, `/i`) and the built frontend from `dist/`.
- Admin login uses the same hostname. `ADMIN_ALLOWED_HOSTS` includes the `workers.dev` host because production admin routes reject ordinary storefront hosts. The Worker forwards the public hostname in `X-Forwarded-Host` because Containers rewrite `Host` to `container`.
- Container disk is ephemeral. The Worker snapshots the filesystem and also copies the SQLite file into Durable Object storage so a sleep or image restart can restore state.
- Keep a single container instance. This application is not designed for multiple Node processes sharing one SQLite file.

## Requirements

- Cloudflare account on the **Workers Paid** plan (Containers are not available on the free plan)
- Docker, for `wrangler deploy` to build the image
- Node.js 22.13+ and npm
- A strong `ADMIN_PASSWORD` stored as a Worker secret, never committed

## Deploy

```bash
npm ci
npx wrangler login
npx wrangler secret put ADMIN_PASSWORD
npm run deploy:cloudflare
```

The first container start can take several minutes while Cloudflare provisions the image. Then open:

- Storefront: `https://apinex-gate.<your-subdomain>.workers.dev/`
- Admin: `https://apinex-gate.<your-subdomain>.workers.dev/admin/login`

Set `SITE_URL`, `API_BASE_URL`, `CORS_ORIGINS`, and `ADMIN_ALLOWED_HOSTS` in `wrangler.jsonc` if the Worker hostname is different, then redeploy so the frontend build and runtime branding match.

Optional secrets, only when you are ready to enable those features:

```bash
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
```

Add the exact Google redirect URI `https://<host>/api/user/auth/google/callback`. Customer Google login stays unavailable until those secrets exist.

## After deploy

1. Confirm `GET /api/health` returns `{"ok":true,...}`.
2. Sign in at `/admin/login` with `ADMIN_PASSWORD`.
3. Add the APInex upstream key in **Admin → Providers** and import models.
4. Do not use paid generation as an unattended smoke test.

Rotate `ADMIN_PASSWORD` with another `wrangler secret put`, then restart the container so the new value is passed at process start. Changing the password revokes existing admin sessions on the next boot.

## Limits of this hosting shape

- SQLite durability depends on the Worker's snapshot and backup loop. Treat this as a pilot host, not a replacement for the VPS backup procedure in [DEPLOYMENT.md](./DEPLOYMENT.md).
- Cold start after idle sleep restores state, then starts Node. The first request after sleep is slower.
- Custom domains are optional. This account currently has no Cloudflare zone, so the default URL is `workers.dev`.
