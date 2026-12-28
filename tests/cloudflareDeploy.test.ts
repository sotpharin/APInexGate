import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { shouldServeStaticSite, staticSiteRoot } from '../server/staticSite.ts'

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

test('Cloudflare deploy files describe a single Node container behind a Worker', () => {
  const wrangler = read('wrangler.jsonc')
  const dockerfile = read('Dockerfile')
  const worker = read('cloudflare/worker.ts')
  const docs = read('docs/CLOUDFLARE.md')

  assert.match(wrangler, /"name": "apinex-gate"/)
  assert.match(wrangler, /"scheduling_policy": "durable_object"/)
  assert.match(wrangler, /"class_name": "GatewayContainer"/)
  assert.match(wrangler, /"ADMIN_PASSWORD"/)
  assert.match(dockerfile, /node:22\.14-bookworm-slim/)
  assert.match(dockerfile, /SERVE_STATIC=1/)
  assert.match(worker, /getByName\(GATEWAY_NAME\)/)
  assert.match(worker, /enableInternet: true/)
  assert.match(worker, /ADMIN_ALLOWED_HOSTS/)
  assert.match(worker, /x-forwarded-host/)
  assert.match(worker, /runningImage/)
  assert.match(read('shared/adminHosts.ts'), /host === 'container'/)
  assert.match(worker, /x-apinex-public-host/)
  assert.match(docs, /workers.dev/)
  assert.equal(existsSync(new URL('../cloudflare/entrypoint.sh', import.meta.url)), true)
})

test('static site serving stays off unless production assets exist', () => {
  const previous = process.env.SERVE_STATIC
  process.env.SERVE_STATIC = '0'
  assert.equal(shouldServeStaticSite(), false)
  if (previous === undefined) delete process.env.SERVE_STATIC
  else process.env.SERVE_STATIC = previous
  assert.equal(staticSiteRoot().endsWith('dist'), true)
})
