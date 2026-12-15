/** One notification as sent by a CirclePin server (see docs/PUSH.md). */
export interface Notification {
  provider: 'apns' | 'fcm'
  target: string
  event_id: string
  title: string
  body: string
}

/** sent: delivered to the provider. invalid: the token is dead, tell the server to forget it. failed: try again later. */
export type Outcome = 'sent' | 'invalid' | 'failed'
