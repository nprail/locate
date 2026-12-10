import type { Config } from './config.js'

/** What the relay needs to wake a device. No names, places or coordinates, ever. */
export interface PushMessage {
  provider: 'apns' | 'fcm'
  target: string // device push token
  event_id: string // opaque; the app fetches GET /v1/events/:id to build the real text
}

/** Delivers pushes. The relay is the only real implementation; the log provider is used when none is configured. */
export interface PushProvider {
  /** Returns targets the provider reports as permanently invalid, so they can be forgotten. */
  send(messages: PushMessage[]): Promise<string[]>
}

/** Generic text shown if the app cannot fetch the event (see docs/PUSH.md). */
export const FALLBACK_TEXT = { title: 'Hearth Locate', body: 'New activity' }

export class RelayPushProvider implements PushProvider {
  constructor(
    private url: string,
    private key: string | undefined,
    private log: { warn: (o: unknown, m: string) => void },
  ) {}

  async send(messages: PushMessage[]): Promise<string[]> {
    if (!messages.length) return []
    try {
      const res = await fetch(`${this.url}/v1/push`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(this.key && { authorization: `Bearer ${this.key}` }) },
        body: JSON.stringify({ notifications: messages.map((m) => ({ ...m, ...FALLBACK_TEXT })) }),
        signal: AbortSignal.timeout(10_000),
      })
      if (!res.ok) throw new Error(`relay responded ${res.status}`)
      const body = (await res.json().catch(() => ({}))) as { invalid_targets?: string[] }
      return body.invalid_targets ?? []
    } catch (err) {
      this.log.warn({ err }, 'push relay failed') // push is best-effort; never fail a request over it
      return []
    }
  }
}

/** Used when no relay is configured: pushes are logged and dropped. */
export class LogPushProvider implements PushProvider {
  constructor(private log: { info: (o: unknown, m: string) => void }) {}
  async send(messages: PushMessage[]) {
    if (messages.length) this.log.info({ count: messages.length }, 'push relay not configured; dropping push')
    return []
  }
}

export function createPushProvider(config: Config, log: any): PushProvider {
  return config.pushRelayUrl
    ? new RelayPushProvider(config.pushRelayUrl.replace(/\/$/, ''), config.pushRelayKey, log)
    : new LogPushProvider(log)
}
