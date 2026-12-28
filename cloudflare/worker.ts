import { DurableObject } from 'cloudflare:workers'

const PORT = 8787
const GATEWAY_NAME = 'apinex-gate'
const INACTIVITY_TIMEOUT_MS = 30 * 60 * 1000
const SNAPSHOT_INTERVAL_MS = 5 * 60 * 1000
const SQLITE_CHUNK_BYTES = 1_500_000
const BOOT_WAIT_ATTEMPTS = 150

type SqliteBackupMeta = {
  chunks: number
  bytes: number
  savedAt: number
}

type SnapshotRecord = {
  snapshot: ContainerSnapshot
  image: string
}

function requiredEnv(env: Env, request: Request): Record<string, string> {
  const host = new URL(request.url).host
  const siteUrl = (env.SITE_URL || `https://${host}`).replace(/\/+$/, '')
  const values: Record<string, string> = {
    NODE_ENV: 'production',
    HOST: '0.0.0.0',
    PORT: String(PORT),
    SERVE_STATIC: '1',
    STATIC_DIR: '/app/dist',
    DB_PATH: '/data/gateway.sqlite',
    DATA_DIR: '/data',
    ACTIVITY_LOG_DIR: '/data/activity-logs',
    SITE_NAME: env.SITE_NAME || 'APInexGate',
    SITE_URL: siteUrl,
    API_BASE_URL: env.API_BASE_URL || `${siteUrl}/v1`,
    API_ORIGIN: env.API_ORIGIN || siteUrl,
    CORS_ORIGINS: env.CORS_ORIGINS || siteUrl,
    ADMIN_ALLOWED_HOSTS: env.ADMIN_ALLOWED_HOSTS || host,
    CONTACT_EMAIL: env.CONTACT_EMAIL || `support@${host}`,
    COOKIE_DOMAIN: env.COOKIE_DOMAIN || '',
    ADMIN_PASSWORD: env.ADMIN_PASSWORD || '',
    GOOGLE_CLIENT_ID: env.GOOGLE_CLIENT_ID || '',
    GOOGLE_CLIENT_SECRET: env.GOOGLE_CLIENT_SECRET || '',
    GOOGLE_REDIRECT_URI: env.GOOGLE_REDIRECT_URI || `${siteUrl}/api/user/auth/google/callback`,
  }
  return values
}

async function readExecStdout(process: { stdout?: ReadableStream | null; output: () => Promise<{ stdout: ArrayBuffer }> }) {
  if (!process.stdout) {
    const output = await process.output()
    return new Uint8Array(output.stdout)
  }
  const reader = process.stdout.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    if (!value) continue
    const bytes = value instanceof Uint8Array ? value : new Uint8Array(value)
    chunks.push(bytes)
    total += bytes.byteLength
  }
  const joined = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    joined.set(chunk, offset)
    offset += chunk.byteLength
  }
  return joined
}

export class GatewayContainer extends DurableObject<Env> {
  private starting: Promise<void> | undefined
  private monitoring: Promise<void> | undefined

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    const container = ctx.container
    if (container?.running) {
      void ctx.blockConcurrencyWhile(() => container.setInactivityTimeout(INACTIVITY_TIMEOUT_MS))
      this.observeExit()
    }
  }

  async fetch(request: Request): Promise<Response> {
    this.starting ??= this.startAndWaitForPort(request).finally(() => {
      this.starting = undefined
    })
    await this.starting

    const incoming = new URL(request.url)
    const forwardedUrl = new URL(request.url)
    forwardedUrl.protocol = 'http:'
    forwardedUrl.hostname = 'container'
    forwardedUrl.port = String(PORT)

    const headers = new Headers(request.headers)
    headers.set('host', incoming.host)
    headers.set('x-forwarded-host', incoming.host)
    headers.set('x-apinex-public-host', incoming.host)
    headers.set('x-forwarded-proto', incoming.protocol.replace(':', '') || 'https')
    const connectingIp = request.headers.get('cf-connecting-ip')
    if (connectingIp) {
      headers.set('cf-connecting-ip', connectingIp)
      headers.set('x-real-ip', connectingIp)
      headers.set('x-forwarded-for', connectingIp)
    }

    const forwarded = new Request(forwardedUrl, {
      method: request.method,
      headers,
      body: request.body,
      redirect: 'manual',
    })
    return this.ctx.container!.getTcpPort(PORT).fetch(forwarded)
  }

  async alarm(): Promise<void> {
    if (!this.ctx.container?.running) return
    await this.persistState()
    await this.ctx.storage.setAlarm(Date.now() + SNAPSHOT_INTERVAL_MS)
  }

  private async startAndWaitForPort(request: Request): Promise<void> {
    const container = this.ctx.container
    if (!container) throw new Error('No container is configured for this Durable Object')

    const currentImage = container.images?.base
    if (container.running && currentImage) {
      const startedImage = await this.ctx.storage.get<string>('runningImage')
      const info = await container.inspect()
      const inspectedImage = info?.image || ''
      const imageChanged =
        (startedImage && startedImage !== currentImage) ||
        (inspectedImage && inspectedImage !== currentImage)
      if (imageChanged) {
        await this.persistState()
        await container.destroy()
        await this.ctx.storage.delete('containerSnapshot')
      }
    }

    if (!container.running) {
      await this.startContainer(request)
      if (currentImage) await this.ctx.storage.put('runningImage', currentImage)
    }

    this.observeExit()
    await container.setInactivityTimeout(INACTIVITY_TIMEOUT_MS)
    await this.waitForExec()
    await this.releaseBootGate()
    await this.waitForHealth()
    await this.ctx.storage.setAlarm(Date.now() + SNAPSHOT_INTERVAL_MS)
  }

  private async startContainer(request: Request): Promise<void> {
    const container = this.ctx.container!
    const image = container.images.base
    const env = requiredEnv(this.env, request)
    const stored = await this.ctx.storage.get<SnapshotRecord>('containerSnapshot')

    const startFromImage = () => {
      container.start({
        image,
        instance: 'basic',
        enableInternet: true,
        env,
      })
    }

    if (stored?.snapshot && stored.image === image) {
      try {
        container.start({
          containerSnapshot: stored.snapshot,
          instance: 'basic',
          enableInternet: true,
          env,
        })
        return
      } catch (error) {
        console.error('Failed to restore container snapshot; starting from the current image', error)
      }
    }

    startFromImage()
  }

  private async waitForExec(): Promise<void> {
    const container = this.ctx.container!
    for (let attempt = 0; attempt < BOOT_WAIT_ATTEMPTS; attempt += 1) {
      try {
        const probe = await container.exec(['true'])
        await probe.exitCode
        return
      } catch {
        await scheduler.wait(200)
      }
    }
    throw new Error('Container did not become ready for startup commands')
  }

  private async releaseBootGate(): Promise<void> {
    const alreadyBooted = await this.ctx.container!.exec(['sh', '-c', 'test -f /data/.boot'])
    const bootStatus = await alreadyBooted.exitCode
    if (bootStatus === 0) return

    const backup = await this.ctx.storage.get<SqliteBackupMeta>('sqliteBackup')
    if (backup && backup.chunks > 0) {
      await this.restoreSqliteBackup(backup)
    }

    const mark = await this.ctx.container!.exec(['sh', '-c', 'mkdir -p /data && touch /data/.boot'])
    const markStatus = await mark.exitCode
    if (markStatus !== 0) {
      throw new Error('Failed to release the container boot gate')
    }
  }

  private async waitForHealth(): Promise<void> {
    const port = this.ctx.container!.getTcpPort(PORT)
    for (let attempt = 0; attempt < 100; attempt += 1) {
      try {
        const response = await port.fetch('http://container/api/health', {
          signal: AbortSignal.timeout(1000),
        })
        await response.body?.cancel()
        if (response.ok) return
      } catch {
        // The Node process is still starting.
      }
      await scheduler.wait(200)
    }
    throw new Error('APInexGate did not become ready on port 8787')
  }

  private async persistState(): Promise<void> {
    try {
      await this.backupSqlite()
    } catch (error) {
      console.error('SQLite backup failed', error)
    }

    try {
      const snapshot = await this.ctx.container!.snapshotContainer({ name: 'apinex-gate' })
      await this.ctx.storage.put('containerSnapshot', {
        snapshot,
        image: this.ctx.container!.images.base,
      } satisfies SnapshotRecord)
    } catch (error) {
      console.error('Container snapshot failed', error)
    }
  }

  private async backupSqlite(): Promise<void> {
    const checkpoint = await this.ctx.container!.exec([
      'node',
      '--input-type=module',
      '-e',
      `import { existsSync } from 'node:fs';
       import Database from 'better-sqlite3';
       if (!existsSync('/data/gateway.sqlite')) process.exit(0);
       const db = new Database('/data/gateway.sqlite');
       db.pragma('wal_checkpoint(TRUNCATE)');
       db.close();`,
    ])
    if ((await checkpoint.exitCode) !== 0) {
      throw new Error('SQLite checkpoint failed')
    }

    const dump = await this.ctx.container!.exec(['sh', '-c', 'if [ -f /data/gateway.sqlite ]; then cat /data/gateway.sqlite; fi'])
    const bytes = await readExecStdout(dump)
    if ((await dump.exitCode) !== 0) {
      throw new Error('SQLite dump failed')
    }
    if (bytes.byteLength === 0) return

    const chunks = Math.ceil(bytes.byteLength / SQLITE_CHUNK_BYTES)
    for (let index = 0; index < chunks; index += 1) {
      const start = index * SQLITE_CHUNK_BYTES
      await this.ctx.storage.put(`sqliteChunk:${index}`, bytes.slice(start, start + SQLITE_CHUNK_BYTES))
    }

    const previous = await this.ctx.storage.get<SqliteBackupMeta>('sqliteBackup')
    if (previous) {
      for (let index = chunks; index < previous.chunks; index += 1) {
        await this.ctx.storage.delete(`sqliteChunk:${index}`)
      }
    }

    await this.ctx.storage.put('sqliteBackup', {
      chunks,
      bytes: bytes.byteLength,
      savedAt: Date.now(),
    } satisfies SqliteBackupMeta)
  }

  private async restoreSqliteBackup(backup: SqliteBackupMeta): Promise<void> {
    const parts: Uint8Array[] = []
    for (let index = 0; index < backup.chunks; index += 1) {
      const chunk = await this.ctx.storage.get<Uint8Array>(`sqliteChunk:${index}`)
      if (!chunk) throw new Error(`Missing SQLite backup chunk ${index}`)
      parts.push(chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk as ArrayBuffer))
    }

    const writer = await this.ctx.container!.exec(['sh', '-c', 'mkdir -p /data && cat > /data/gateway.sqlite'], {
      stdin: 'pipe',
    })
    if (!writer.stdin) throw new Error('Container restore did not provide stdin')
    const sink = writer.stdin.getWriter()
    for (const part of parts) {
      await sink.write(part)
    }
    await sink.close()
    if ((await writer.exitCode) !== 0) {
      throw new Error('Failed to restore SQLite backup into the container')
    }
  }

  private observeExit(): void {
    if (this.monitoring) return
    this.monitoring = this.ctx
      .container!.monitor()
      .then(() => console.log('APInexGate container exited'))
      .catch((error: unknown) => console.error('APInexGate container failed', error))
      .finally(() => {
        this.monitoring = undefined
      })
    this.ctx.waitUntil(this.monitoring)
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    return env.GATEWAY.getByName(GATEWAY_NAME).fetch(request)
  },
} satisfies ExportedHandler<Env>
