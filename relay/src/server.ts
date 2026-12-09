import { timingSafeEqual } from 'node:crypto'
import http from 'node:http'
import { Apns } from './apns.js'
import type { Config } from './config.js'
import { Fcm } from './fcm.js'
import type { Notification, Outcome } from './types.js'

const MAX_BODY = 256 * 1024
const MAX_BATCH = 500
const CONCURRENCY = 25

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

function parse(body: unknown): Notification[] | null {
  const list = (body as { notifications?: unknown })?.notifications
  if (!Array.isArray(list) || list.length > MAX_BATCH) return null
  const str = (v: unknown, max: number) => typeof v === 'string' && v.length > 0 && v.length <= max
  const ok = list.every(
    (n) =>
      (n?.provider === 'apns' || n?.provider === 'fcm') &&
      str(n.target, 4096) &&
      str(n.event_id, 64) &&
      str(n.title, 200) &&
      str(n.body, 500),
  )
  return ok ? list : null
}

/**
 * POST /v1/push  { notifications: [...] }  →  { sent, failed, invalid_targets }
 * Stateless. Tokens, event ids and text are never logged or stored.
 */
export function createRelay(config: Config) {
  const apns = config.apns && new Apns(config.apns)
  const fcm = config.fcm && new Fcm(config.fcm)
  const hits = new Map<string, { n: number; reset: number }>()

  function limited(who: string) {
    const now = Date.now()
    const h = hits.get(who)
    if (!h || h.reset < now) {
      hits.set(who, { n: 1, reset: now + 60_000 })
      return false
    }
    return ++h.n > config.ratePerMinute
  }

  async function deliver(n: Notification): Promise<Outcome> {
    const p = n.provider === 'apns' ? apns : fcm
    return p ? p.send(n) : 'failed' // provider not configured on this relay
  }

  const server = http.createServer(async (req, res) => {
    const reply = (status: number, body: object) => {
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
    }
    try {
      if (req.method === 'GET' && req.url === '/healthz') return reply(200, { ok: true, apns: !!apns, fcm: !!fcm })
      if (req.method !== 'POST' || req.url !== '/v1/push') return reply(404, { error: 'not_found' })

      const auth = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? ''
      if (config.keys.length && !config.keys.some((k) => same(k, auth))) return reply(401, { error: 'unauthorized' })
      if (limited(config.keys.length ? auth : (req.socket.remoteAddress ?? '')))
        return reply(429, { error: 'rate_limited' })

      let size = 0
      const chunks: Buffer[] = []
      for await (const c of req) {
        size += c.length
        if (size > MAX_BODY) return reply(413, { error: 'too_large' })
        chunks.push(c)
      }
      let body: unknown
      try {
        body = JSON.parse(Buffer.concat(chunks).toString())
      } catch {
        return reply(400, { error: 'bad_json' })
      }
      const list = parse(body)
      if (!list) return reply(400, { error: 'bad_request' })

      const invalid: string[] = []
      let sent = 0,
        failed = 0
      for (let i = 0; i < list.length; i += CONCURRENCY) {
        const batch = list.slice(i, i + CONCURRENCY)
        const outcomes = await Promise.all(batch.map(deliver))
        outcomes.forEach((o, j) => {
          if (o === 'sent') sent++
          else if (o === 'failed') failed++
          else invalid.push(batch[j].target)
        })
      }
      console.log(JSON.stringify({ msg: 'push', sent, failed, invalid: invalid.length }))
      reply(200, { sent, failed, invalid_targets: invalid })
    } catch {
      if (!res.headersSent) reply(500, { error: 'internal' })
    }
  })
  server.on('close', () => apns?.close())
  return server
}
