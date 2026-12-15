import type { Ctx } from './context.js'
import { broadcastMember } from './members.js'
import { recordEvent } from './notify.js'
import { closeIdleTrips, deleteOldTrips } from './trips.js'

/** Alert once when a user (not paused) has been silent longer than the circle's threshold. */
export async function runStaleCheck(ctx: Ctx) {
  const { rows } = await ctx.db.query(
    `UPDATE users u SET stale_alerted = true
     FROM memberships m JOIN circles c ON c.id = m.circle_id
     WHERE m.user_id = u.id AND u.paused_at IS NULL AND NOT u.stale_alerted
       AND (SELECT max(last_position_at) FROM devices WHERE user_id = u.id) < now() - make_interval(mins => c.stale_minutes)
     RETURNING u.id AS user_id, m.circle_id`,
  )
  for (const r of rows) {
    await recordEvent(ctx, { circle_id: r.circle_id, user_id: r.user_id, type: 'stale', audience: 'others' })
    await broadcastMember(ctx, r.circle_id, r.user_id) // refresh the `stale` flag on maps
  }
}

/** Delete positions, events and (if configured) trips past their retention windows, plus dead invites. */
export async function runRetention(ctx: Ctx) {
  await ctx.db.query(
    `DELETE FROM positions p USING devices d, memberships m, circles c
     WHERE p.device_id = d.id AND m.user_id = d.user_id AND c.id = m.circle_id
       AND p.ts < now() - make_interval(days => c.retention_days)`,
  )
  // Rejected fixes are only kept briefly, for debugging.
  await ctx.db.query("DELETE FROM positions WHERE status = 'rejected' AND ts < now() - interval '3 days'")
  await ctx.db.query(
    `DELETE FROM events e USING circles c WHERE c.id = e.circle_id AND e.ts < now() - make_interval(days => c.retention_days)`,
  )
  await deleteOldTrips(ctx) // trips follow their own setting: kept forever unless the circle sets trip_retention_days
  await ctx.db.query(
    "DELETE FROM invites WHERE expires_at < now() - interval '1 day' OR used_at < now() - interval '1 day'",
  )
}

/** Start the periodic jobs; returns a stop function. */
export function startJobs(ctx: Ctx) {
  const safe = (name: string, fn: (c: Ctx) => Promise<void>) => () =>
    fn(ctx).catch((err) => ctx.log.warn({ err }, `${name} failed`))
  const timers = [
    setInterval(safe('stale check', runStaleCheck), 60_000),
    setInterval(safe('trip check', closeIdleTrips), 60_000),
    setInterval(safe('retention', runRetention), 3600_000),
    setInterval(() => ctx.hub.heartbeat(), 30_000),
  ]
  safe('retention', runRetention)()
  timers.forEach((t) => t.unref())
  return () => timers.forEach(clearInterval)
}
