import { createSign } from 'node:crypto'
import type { Config } from './config.js'
import type { Notification, Outcome } from './types.js'

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url')

/** FCM HTTP v1 with a service account (no Firebase SDK). Sends high-priority data-only messages. */
export class Fcm {
  private access?: { token: string; expires: number }

  constructor(private c: NonNullable<Config['fcm']>) {}

  private async accessToken() {
    if (this.access && this.access.expires > Date.now() + 60_000) return this.access.token
    const iat = Math.floor(Date.now() / 1000)
    const input = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: this.c.clientEmail, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: this.c.tokenUri, iat, exp: iat + 3600 })}`
    const assertion = `${input}.${createSign('RSA-SHA256').update(input).sign(this.c.privateKey, 'base64url')}`
    const res = await fetch(this.c.tokenUri, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
      signal: AbortSignal.timeout(10_000),
    })
    if (!res.ok) throw new Error(`token endpoint ${res.status}`)
    const j = (await res.json()) as { access_token: string; expires_in: number }
    this.access = { token: j.access_token, expires: Date.now() + j.expires_in * 1000 }
    return j.access_token
  }

  async send(n: Notification): Promise<Outcome> {
    if (!/^[\w:.-]{20,4096}$/.test(n.target)) return 'invalid'
    try {
      const res = await fetch(`${this.c.url}/v1/projects/${this.c.projectId}/messages:send`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${await this.accessToken()}` },
        // Data only: the app fetches the event and builds the notification itself.
        body: JSON.stringify({
          message: {
            token: n.target,
            data: { event_id: n.event_id, title: n.title, body: n.body },
            android: { priority: 'HIGH' },
          },
        }),
        signal: AbortSignal.timeout(10_000),
      })
      if (res.ok) return 'sent'
      if (res.status === 404 || res.status === 400) return 'invalid' // UNREGISTERED / INVALID_ARGUMENT
      if (res.status === 401) this.access = undefined
      return 'failed'
    } catch {
      return 'failed'
    }
  }
}
