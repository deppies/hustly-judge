import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { createHandler } from './app.mjs'
import { openStore } from './store.mjs'
import { openRadar } from './radar.mjs'

const port = Number(process.env.PORT ?? 4173)
const host = process.env.HOST ?? '127.0.0.1'
const publicRoot = new URL('../public/', import.meta.url)
const pages = new Set(['/', '/radar', '/rubric', '/soat-bai', '/nop-bai', '/so-loai', '/giam-khao', '/ket-qua'])
const contentTypes = {
  html: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  woff2: 'font/woff2'
}

const store = openStore()
const radar = openRadar()
store.sweep()
const sweepTimer = setInterval(() => store.sweep(), 15 * 60_000)
sweepTimer.unref()
const clientOrigin = process.env.CLIENT_ORIGIN
if (clientOrigin && (new URL(clientOrigin).origin !== clientOrigin || !clientOrigin.startsWith('https://'))) {
  throw new Error('CLIENT_ORIGIN must be an HTTPS origin without a path or trailing slash.')
}
const handle = createHandler(store, { clientOrigin, radar })

function requestOrigin(req) {
  const forwarded = process.env.TRUST_PROXY === 'true' && req.headers['x-forwarded-proto'] === 'https'
  const protocol = forwarded || req.socket.encrypted ? 'https:' : 'http:'
  return `${protocol}//${req.headers.host ?? `127.0.0.1:${port}`}`
}

async function staticResponse(path, method) {
  if (!['GET', 'HEAD'].includes(method)) return new Response('Phương thức không hợp lệ.', { status: 405 })
  if (path === '/') return new Response(null, { status: 302, headers: { Location: '/soat-bai' } })
  const cleanPath = path.endsWith('/') ? path.slice(0, -1) : path
  const file = pages.has(cleanPath) ? 'index.html' : cleanPath.slice(1)
  const type = contentTypes[file.split('.').at(-1)]
  if (!type || !/^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_.-]+$/.test(file) || file.startsWith('.')) {
    return new Response('Không tìm thấy trang.', { status: 404 })
  }
  try {
    const content = await readFile(new URL(file, publicRoot))
    return new Response(method === 'HEAD' ? null : content, {
      headers: {
        'Content-Type': type,
        'Content-Length': String(content.byteLength),
        'Cache-Control': 'no-cache',
        'Content-Security-Policy': "default-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff'
      }
    })
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'EISDIR') return new Response('Không tìm thấy trang.', { status: 404 })
    throw error
  }
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, requestOrigin(req))
    const method = req.method ?? 'GET'
    const response = url.pathname.startsWith('/api/')
      ? await handle(new Request(url, {
        method, headers: req.headers,
        ...(!['GET', 'HEAD'].includes(method) && { body: Readable.toWeb(req), duplex: 'half' })
      }))
      : await staticResponse(url.pathname, method)
    res.writeHead(response.status, Object.fromEntries(response.headers))
    if (!response.body) res.end()
    else Readable.fromWeb(response.body).on('error', () => res.destroy()).pipe(res)
  } catch {
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('Không xử lý được yêu cầu.')
  }
})

server.requestTimeout = 30_000
server.headersTimeout = 15_000
server.listen(port, host, () => {
  const endpoint = server.address()
  console.log(`Hustly Judge · http://${host}:${endpoint.port}`)
})

function stop() {
  clearInterval(sweepTimer)
  server.close(() => { store.close(); radar.close() })
}

process.once('SIGINT', stop)
process.once('SIGTERM', stop)
