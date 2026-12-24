# APInexGate Store Platform (staging)

Separate Telegram-first AI subscription storefront and administration console for APInexGate.

## Staging resources
- Worker: `apinex-store-staging`
- D1: `apinex-store-staging-db` (APAC)
- URL: https://apinex-store-staging.repsurvey.workers.dev/
- Health: `/health`
- Telegram webhook: `/telegram/webhook`

## Architecture
Telegram Bot -> Cloudflare Worker -> D1 -> APInexGate upstream API.
The storefront/admin console and the upstream APInexGate gateway are separate services.

## Required D1 binding
- `DB`: database `apinex-store-staging-db`

## Required Worker secrets
- `ADMIN_PASSWORD`: strong administrator password
- `ADMIN_SECRET`: HMAC signing secret (already created in staging)
- `TELEGRAM_BOT_TOKEN`: BotFather token
- `TELEGRAM_WEBHOOK_SECRET`: random webhook secret (1–256 characters)
- `APINEX_BASE_URL`: APInex API base URL, without trailing slash
- `APINEX_API_KEY`: upstream API key

Never commit secrets. Configure them in Cloudflare Worker settings.

## Telegram webhook
Configure Telegram webhook URL:
`https://apinex-store-staging.repsurvey.workers.dev/telegram/webhook`
Set Telegram `secret_token` to the exact `TELEGRAM_WEBHOOK_SECRET`.

## Model catalog
The current sync route calls `GET {APINEX_BASE_URL}/models` with bearer auth. Confirm the real APInex endpoint/auth scheme before connecting a paid upstream account. Model catalog import is metadata only; pricing, quota accounting, API-key issuance, and usage enforcement still require completion.

## Payments
Current flow is manual receipt proof + administrator approval. KHQR/Bakong and ABA PayWay are not integrated. Never auto-activate from an unverified screenshot. Automated provider callbacks must have signature verification and idempotency.

## Development
- `src/worker.js`: deployed Worker source
- `schema.sql`: D1 schema
- `wrangler.toml`: staging binding configuration

## Security / release gates
- Staging only; do not connect production customers or production API credentials.
- Restrict admin routes with Cloudflare Access before public use.
- Add login rate limiting and narrow CORS allowlist before public use.
- Use separate upstream staging API credentials with capped spend.
- Never log prompts, provider credentials, or raw API keys.
- Validate package/order/subscription, quota, expiry, API key, and webhook behavior end-to-end before production.
