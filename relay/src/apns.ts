import { createPrivateKey, sign } from 'node:crypto'
import http2 from 'node:http2'
import type { Config } from './config.js'
import type { Notification, Outcome } from './types.js'

const PRODUCTION = 'https://api.push.apple.com'
const SANDBOX = 'https://api.sandbox.push.apple.com'
const DEAD_TOKEN = new Set(['Unregistered', 'DeviceTokenNotForTopic'])

const b64 = (v: Buffer | object) => Buffer.from(v instanceof Buffer ? v : JSON.stringify(v)).toString('base64url')

/** APNs over HTTP/2 with token auth (.p8 key). One long-lived connection per host. */
export class Apns {
  private sessions = new Map<string, http2.ClientHttp2Session>()
  private jwt?: { value: string; at: number }

  constructor(private c: NonNullable<Config['apns']>) {}

  /** Apple wants a fresh provider token every 20–60 minutes. */
  private token(force = false) {
    if (!force && this.jwt && Date.now() - this.jwt.at < 40 * 60_000) return this.jwt.value
    const iat = Math.floor(Date.now() / 1000)
    const input = `${b64({ alg: 'ES256', kid: this.c.keyId })}.${b64({ iss: this.c.teamId, iat })}`
    const sig = sign('sha256', Buffer.from(input), { key: createPrivateKey(this.c.key), dsaEncoding: 'ieee-p1363' })
    this.jwt = { value: `${input}.${b64(sig)}`, at: Date.now() }
    return this.jwt.value
  }

  private session(host: string) {
    let s = this.sessions.get(host)
    if (!s || s.closed || s.destroyed) {
      s = http2.connect(host)
      s.on('error', () => this.sessions.delete(host))
      s.on('close', () => this.sessions.delete(host))
      s.unref()
      this.sessions.set(host, s)
    }
    return s
  }

  private post(host: string, n: Notification, jwt: string) {
    return new Promise<{ status: number; reason?: string }>((resolve, reject) => {
      const req = this.session(host).request({
        ':method': 'POST',
        ':path': `/3/device/${n.target}`,
        authorization: `bearer ${jwt}`,
        'apns-topic': this.c.topic,
        'apns-push-type': 'alert',
        'apns-priority': '10',
      })
      let status = 0,
        data = ''
      req.setTimeout(10_000, () => req.close(http2.constants.NGHTTP2_CANCEL))
      req.on('response', (h) => {
        status = Number(h[':status'])
      })
      req.on('data', (d) => {
        data += d
      })
      req.on('error', reject)
      req.on('close', () => {
        if (!status) return reject(new Error('no response'))
        let reason
        try {
          reason = JSON.parse(data).reason
        } catch {}
        resolve({ status, reason })
      })
      // event_id sits beside `aps`, where the iOS Notification Service Extension reads it.
      req.end(
        JSON.stringify({
          aps: { alert: { title: n.title, body: n.body }, 'mutable-content': 1, sound: 'default' },
          event_id: n.event_id,
        }),
      )
    })
  }

  async send(n: Notification): Promise<Outcome> {
    if (!/^[0-9a-fA-F]{32,200}$/.test(n.target)) return 'invalid'
    const hosts = this.c.host
      ? [this.c.host]
      : this.c.env === 'production'
        ? [PRODUCTION]
        : this.c.env === 'sandbox'
          ? [SANDBOX]
          : [PRODUCTION, SANDBOX]
    try {
      for (const host of hosts) {
        let r = await this.post(host, n, this.token())
        if (r.reason === 'ExpiredProviderToken') r = await this.post(host, n, this.token(true))
        if (r.status === 200) return 'sent'
        if (r.status === 410 || DEAD_TOKEN.has(r.reason ?? '')) return 'invalid'
        if (r.reason !== 'BadDeviceToken') return 'failed' // bad key/topic, throttled, Apple trouble
        // BadDeviceToken: maybe a token for the other environment. Try it, else it is invalid.
      }
      return 'invalid'
    } catch {
      return 'failed'
    }
  }

  close() {
    for (const s of this.sessions.values()) s.destroy()
  }
}
