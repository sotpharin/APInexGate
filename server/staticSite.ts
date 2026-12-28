import { createReadStream, existsSync, statSync } from 'node:fs'
import { extname, join, normalize, resolve, sep } from 'node:path'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'

const MIME_TYPES: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.gif': 'image/gif',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
}

function isBackendPath(urlPath: string) {
  return (
    urlPath === '/api' ||
    urlPath.startsWith('/api/') ||
    urlPath === '/v1' ||
    urlPath.startsWith('/v1/') ||
    urlPath === '/i' ||
    urlPath.startsWith('/i/')
  )
}

function safeFilePath(root: string, urlPath: string) {
  const decoded = decodeURIComponent(urlPath.split('?')[0] || '/')
  const relative = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '')
  const resolved = resolve(root, normalize(relative))
  const rootWithSep = root.endsWith(sep) ? root : `${root}${sep}`
  if (resolved !== root && !resolved.startsWith(rootWithSep)) return null
  return resolved
}

function sendFile(reply: FastifyReply, filePath: string) {
  const type = MIME_TYPES[extname(filePath).toLowerCase()] || 'application/octet-stream'
  const hashedAsset = filePath.includes(`${sep}assets${sep}`)
  reply.header('Content-Type', type)
  reply.header('Cache-Control', hashedAsset ? 'public, max-age=31536000, immutable' : 'no-cache')
  return reply.send(createReadStream(filePath))
}

export function staticSiteRoot() {
  return resolve(process.env.STATIC_DIR || join(process.cwd(), 'dist'))
}

export function shouldServeStaticSite() {
  if (process.env.SERVE_STATIC === '0') return false
  if (process.env.SERVE_STATIC === '1') return existsSync(join(staticSiteRoot(), 'index.html'))
  return process.env.NODE_ENV === 'production' && existsSync(join(staticSiteRoot(), 'index.html'))
}

export function registerStaticSite(app: FastifyInstance) {
  if (!shouldServeStaticSite()) return

  const root = staticSiteRoot()
  const indexHtml = join(root, 'index.html')

  app.setNotFoundHandler((request: FastifyRequest, reply: FastifyReply) => {
    const urlPath = (request.url || '/').split('?')[0] || '/'
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return reply.code(404).send({ statusCode: 404, error: 'Not Found', message: 'Not Found' })
    }
    if (isBackendPath(urlPath)) {
      if (urlPath.startsWith('/v1')) {
        return reply.code(404).send({
          error: { message: 'Not Found', type: 'invalid_request_error', param: null, code: 404 },
        })
      }
      return reply.code(404).send({ statusCode: 404, error: 'Not Found', message: 'Not Found' })
    }

    const filePath = safeFilePath(root, urlPath)
    if (filePath && existsSync(filePath) && statSync(filePath).isFile()) {
      return sendFile(reply, filePath)
    }
    return sendFile(reply, indexHtml)
  })
}
