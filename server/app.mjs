import { makeState } from './state.mjs'
import { AppError } from './errors.mjs'
import { sampleFile, workflow } from './workflow.mjs'

const COOKIE = 'hustly_judge'
const MAX_REQUEST_BYTES = 2_900_000
const REPLAYABLE_WRITES = new Set(['/api/submission', '/api/results/publish'])
const SAFE_HEADERS = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY'
}

function json(payload, status = 200, headers = {}) {
  return Response.json(payload, { status, headers: { ...SAFE_HEADERS, ...headers } })
}

function fileResponse({ file, name }) {
  const utf8Name = encodeURIComponent(name.toWellFormed()).replace(/[!'()*]/g, character =>
    `%${character.charCodeAt(0).toString(16).toUpperCase()}`)
  return new Response(file, {
    headers: {
      ...SAFE_HEADERS,
      'Content-Disposition': `attachment; filename="memo.pdf"; filename*=UTF-8''${utf8Name}`,
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Content-Type': 'application/pdf'
    }
  })
}

async function readJson(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) {
    throw new AppError(400, 'JSON_REQUIRED', 'Yêu cầu cần có nội dung JSON.')
  }
  if (Number(request.headers.get('content-length')) > MAX_REQUEST_BYTES) {
    throw new AppError(413, 'BODY_TOO_LARGE', 'Tệp vượt giới hạn 2 MiB.')
  }
  const reader = request.body?.getReader()
  const chunks = []
  let size = 0
  if (!reader) throw new AppError(400, 'JSON_REQUIRED', 'Yêu cầu cần có nội dung JSON.')
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > MAX_REQUEST_BYTES) {
      void reader.cancel()
      throw new AppError(413, 'BODY_TOO_LARGE', 'Tệp vượt giới hạn 2 MiB.')
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  try {
    const parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new TypeError()
    return parsed
  } catch {
    throw new AppError(400, 'INVALID_JSON', 'Nội dung JSON không hợp lệ.')
  }
}

function cookieId(request) {
  const cookies = request.headers.get('cookie') ?? ''
  return new RegExp(`(?:^|;\\s*)${COOKIE}=([0-9a-f]{64})(?=;|$)`).exec(cookies)?.[1]
}

function resultResponse(value, headers) {
  return value?.file ? fileResponse(value) : json({ data: value }, 200, headers)
}

function sameActorAndGeneration(previous, current) {
  return previous.generation === current.generation &&
    previous.actor.role === current.actor.role &&
    previous.actor.teamId === current.actor.teamId &&
    previous.actor.judgeId === current.actor.judgeId
}

export function createHandler(store, runtime = {}) {
  // Single-process mutations serialize within each session; the storage compare-and-set
  // also protects a worker deployment where requests can hit independent isolates.
  const mutations = new Map()
  const localRunning = new Set()
  let lastRadarScan = 0
  async function serial(id, action) {
    const previous = mutations.get(id) ?? Promise.resolve()
    const pending = previous.then(action, action)
    mutations.set(id, pending)
    try {
      return await pending
    } finally {
      if (mutations.get(id) === pending) mutations.delete(id)
    }
  }

  async function handle(request, externalClient) {
    const url = new URL(request.url)
    const { method } = request
    const path = url.pathname
    try {
      if (!['GET', 'POST'].includes(method)) throw new AppError(405, 'INVALID_METHOD', 'Phương thức không hợp lệ.')
      if (method === 'GET' && path === '/api/health') return json({ data: { status: 'ok' } })
      const fixture = /^\/api\/fixtures\/([a-z0-9-]+)$/.exec(path)
      if (method === 'GET' && fixture) return fileResponse(await sampleFile(fixture[1]))

      if (method === 'POST') {
        const origin = request.headers.get('origin')
        const crossSite = request.headers.get('sec-fetch-site') === 'cross-site'
        if (!externalClient && (crossSite || (origin && origin !== url.origin))) {
          throw new AppError(403, 'INVALID_ORIGIN', 'Yêu cầu phải đến từ trang demo.')
        }
      }

      let id = externalClient ? /^Bearer ([0-9a-f]{64})$/.exec(request.headers.get('authorization') ?? '')?.[1] : cookieId(request)
      let record = id ? await store.get(id) : null
      const headers = {}
      if (!record && method === 'GET' && path === '/api/session') {
        const state = await makeState('ready')
        id = await store.create(state)
        record = { state, version: 0 }
        const secure = url.protocol === 'https:' ? '; Secure' : ''
        if (externalClient) headers['X-Judge-Session'] = id
        else headers['Set-Cookie'] = `${COOKIE}=${id}; Path=/; Max-Age=86400; HttpOnly; SameSite=Lax${secure}`
      }
      if (!record) throw new AppError(409, 'SESSION_REQUIRED', 'Phiên chưa mở hoặc đã hết hạn. Hãy tải lại trang.')
      if (path === '/api/radar' && method === 'GET' && runtime.radar) return resultResponse(runtime.radar.read(), headers)
      if (path === '/api/radar/scan' && method === 'POST' && runtime.radar) {
        await readJson(request)
        if (record.state.actor.role !== 'organizer') throw new AppError(403, 'FORBIDDEN', 'Chọn vai ban tổ chức để quét nguồn.')
        if (Date.now() - lastRadarScan < 300_000) throw new AppError(429, 'SCAN_LIMIT', 'Vui lòng đợi 5 phút trước lần quét tiếp theo.')
        lastRadarScan = Date.now()
        return resultResponse(await runtime.radar.scan(), headers)
      }
      if (method === 'GET') {
        // Persisted running state remains visible across workers. Treat abandoned work
        // as retryable after the provider's bounded timeout and retry window passes.
        if (path === '/api/triage') {
          for (const [submissionId, entry] of Object.entries(record.state.assessments)) {
            if (entry.status === 'running' && !localRunning.has(`${id}:${submissionId}`) &&
                Date.now() - (entry.startedAt ?? 0) > 120_000) {
              record.state.assessments[submissionId] = { status: 'error', error: 'Lần chạy trước đã dừng. Hãy thử lại.' }
            }
          }
        }
        return resultResponse(await workflow({ store, id, state: record.state, runtime }, method, path, {}), headers)
      }
      const input = await readJson(request)
      return await serial(id, async () => {
        const activeKey = path === '/api/triage' ? `${id}:${input.submissionId}` : null
        if (activeKey) localRunning.add(activeKey)
        try {
          const first = await store.get(id)
          if (!first) throw new AppError(409, 'SESSION_REQUIRED', 'Phiên đã hết hạn. Hãy tải lại trang.')
          async function apply(snapshot) {
            let { version } = snapshot
            const initialState = snapshot.state
            const persist = async ({ state = initialState, ...options } = {}) => {
              version = await store.save(id, state, { ...options, expectedVersion: version })
            }
            return workflow({ store, id, state: initialState, persist, runtime }, method, path, input)
          }
          try {
            return resultResponse(await apply(first), headers)
          } catch (error) {
            if (error.code !== 'SESSION_CONFLICT' || !REPLAYABLE_WRITES.has(path)) throw error
            const latest = await store.get(id)
            if (!latest || !sameActorAndGeneration(first.state, latest.state)) throw error
            // The official submission signature and publication record decide whether this request already succeeded.
            return resultResponse(await apply(latest), headers)
          }
        } finally {
          if (activeKey) localRunning.delete(activeKey)
        }
      })
    } catch (error) {
      if (Number.isInteger(error.status) && error.status >= 400 && error.status <= 599 && typeof error.code === 'string') {
        return json({ error: { code: error.code, message: error.message } }, error.status)
      }
      // Do not emit provider responses, uploaded input, session identifiers or stack traces.
      console.error('Judge API encountered an unexpected error', { method, area: path.split('/')[2] ?? 'root' })
      return json({ error: { code: 'INTERNAL_ERROR', message: 'Đã xảy ra lỗi. Hãy tải lại hoặc thử lại.' } }, 500)
    }
  }

  return async function respond(request) {
    const origin = request.headers.get('origin')
    const externalClient = Boolean(runtime.clientOrigin && origin === runtime.clientOrigin)
    if (!externalClient) {
      const response = await handle(request, false)
      if (runtime.clientOrigin) response.headers.append('Vary', 'Origin')
      return response
    }
    const corsHeaders = {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Expose-Headers': 'X-Judge-Session, Content-Disposition',
      Vary: 'Origin',
    }
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: {
        ...corsHeaders,
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      } })
    }
    const response = await handle(request, true)
    for (const [name, value] of Object.entries(corsHeaders)) response.headers.set(name, value)
    return response
  }
}
