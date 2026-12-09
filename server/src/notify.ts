import type { Ctx } from './context.js'
import type { PushMessage } from './push.js'

export type EventType = 'arrive' | 'leave' | 'paused' | 'resumed' | 'stale' | 'permission_revoked'

export interface NewEvent {
  circle_id: string
  user_id: string // who the event is about
  type: EventType
  place_id?: string
  place_name?: string
  ts?: Date
  /** Who gets a push: everyone else, admins only, or nobody (still shown live and in the timeline). */
  audience: 'others' | 'admins' | 'none'
}

/** Replayed offline-queue events older than this are recorded but never pushed. */
const PUSH_MAX_AGE_MS = 15 * 60_000

/** Store an event, broadcast it to connected clients, and push it to the audience's devices. */
export async function recordEvent(ctx: Ctx, e: NewEvent) {
  const { rows } = await ctx.db.query(
    `INSERT INTO events (circle_id, user_id, place_id, place_name, type, ts)
     VALUES ($1,$2,$3,$4,$5,COALESCE($6, now()))
     RETURNING id, user_id, place_id, place_name, type, ts`,
    [e.circle_id, e.user_id, e.place_id ?? null, e.place_name ?? null, e.type, e.ts ?? null],
  )
  const event = rows[0]
  ctx.hub.broadcast(e.circle_id, { type: 'event.created', event })

  if (e.audience === 'none' || Date.now() - event.ts.getTime() > PUSH_MAX_AGE_MS) return event
  const targets = await ctx.db.query(
    `SELECT d.push_provider AS provider, d.push_target AS target
     FROM devices d JOIN users u ON u.id = d.user_id JOIN memberships m ON m.user_id = u.id
     WHERE m.circle_id = $1 AND u.id <> $2 AND d.push_target IS NOT NULL
       AND ($3 = 'others' OR u.role = 'admin')`,
    [e.circle_id, e.user_id, e.audience],
  )
  const messages: PushMessage[] = targets.rows.map((t) => ({ ...t, event_id: event.id }))
  const invalid = await ctx.push.send(messages)
  if (invalid.length)
    await ctx.db.query('UPDATE devices SET push_provider = NULL, push_target = NULL WHERE push_target = ANY($1)', [
      invalid,
    ])
  return event
}
