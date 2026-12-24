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
The model sync route calls `GET {APINEX_BASE_URL}/models` with bearer auth. To use the existing Cloudflare APInex gateway, set `APINEX_BASE_URL=https://apinex-gateway.repsurvey.workers.dev/v1` and set `APINEX_API_KEY` to the same gateway token currently configured as the `op` secret on that gateway. The Store sends the token as a Bearer credential; the existing gateway then forwards to APInex. Do not change the existing gateway secret or production worker as part of staging setup. Model import, per-model retail price fields, customer key issuance, non-streaming proxy, and basic token usage/quota accounting are present in this staging build.

## Payments — manual verification only
- Orders are created with `payment_method='manual'` and remain `pending_payment` until an administrator approves or rejects them.
- Admin dashboard → **Manual payment instructions**: save bank/account details and transfer instructions. The Telegram bot includes these instructions in the order confirmation.
- Customer sends `/reference TRANSFER_REFERENCE` and uploads a receipt photo to the bot. The reference and Telegram receipt file ID are attached to the latest pending order.
- Admin checks the bank transaction and receipt independently, then uses **Approve** or **Reject** in the dashboard. Approval activates the subscription and issues a customer API key; rejection records an admin note.
- A receipt image alone is not proof of settled funds. Never auto-activate based on a screenshot or customer-supplied reference.
- No KHQR/Bakong, ABA PayWay, card processor, or automatic payment callback is enabled or integrated. Do not enable an automated provider without signature verification, idempotency, and reconciliation.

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
