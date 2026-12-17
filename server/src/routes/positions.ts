import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { requireAuth } from '../auth.js'
import type { Ctx } from '../context.js'
import { haversineM, nextInside } from '../geofence.js'
import { broadcastMember, updateDevice } from '../members.js'
import { recordEvent } from '../notify.js'
import { trackTrips, type Fix } from '../trips.js'
import { HttpError } from '../errors.js'
import { ingest, type Fix as Fix_, type FilterState } from '../fixfilter.js'

const position = z.object({
  ts: z.coerce.date(),
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  accuracy: z.number().min(0).max(100000).nullish(),
  speed: z.number().min(0).max(1000).nullish(), // m/s
  heading: z.number().min(0).lt(360).nullish(), // degrees clockwise from north, if the phone has a course
  battery: z.number().min(0).max(1).nullish(),
  source: z.enum(['gps', 'significant', 'region', 'manual']).default('gps'),
})

/** Run the geofence engine for one fix; emit arrive/leave events on state changes. */
async function runGeofences(ctx: Ctx, circleId: string, userId: string, p: z.infer<typeof position>) {
  const [places, presence] = await Promise.all([
    ctx.db.query('SELECT id, name, lat, lon, radius_m FROM places WHERE circle_id = $1', [circleId]),
    ctx.db.query('SELECT place_id, inside FROM place_presence WHERE user_id = $1', [userId]),
  ])
  const was = new Map<string, boolean>(presence.rows.map((r) => [r.place_id, r.inside]))
  for (const place of places.rows) {
    const wasInside = was.get(place.id) ?? false
    const isInside = nextInside(wasInside, haversineM(p, place), place.radius_m, p.accuracy ?? null)
    if (isInside === wasInside) continue
    // Only the request that actually flips the row emits the event (safe under concurrent uploads).
    const flipped = await ctx.db.query(
      `INSERT INTO place_presence (user_id, place_id, inside) VALUES ($1,$2,$3)
       ON CONFLICT (user_id, place_id) DO UPDATE SET inside = $3 WHERE place_presence.inside <> $3
       RETURNING 1`,
      [userId, place.id, isInside],
    )
    if (flipped.rowCount)
      await recordEvent(ctx, {
        circle_id: circleId,
        user_id: userId,
        type: isInside ? 'arrive' : 'leave',
        place_id: place.id,
        place_name: place.name,
        ts: p.ts,
        audience: 'others',
      })
  }
}

/** What the filter decided for a fix. `update` is set when an already stored row may need its status changed. */
type Row = { status: 'accepted' | 'held' | 'rejected'; reason: string | null; update: boolean }
type Parsed = z.infer<typeof position>
type Cand = Fix_ & { p: Parsed }

/** Fixes without a usable accuracy get this radius so they can still be judged. */
const UNKNOWN_ACCURACY_M = 50

/** Position ingest: phones upload batches (the offline queue drains here). */
export default async function positionRoutes(app: FastifyInstance) {
  const ctx = app.ctx
  const { db } = ctx
  const states = new Map<string, FilterState<Cand>>()
  const queues = new Map<string, Promise<unknown>>()

  /** Run `fn` after the device's previous batch has finished. */
  function serially<T>(deviceId: string, fn: () => Promise<T>): Promise<T> {
    const run = (queues.get(deviceId) ?? Promise.resolve()).then(fn)
    const tail = run.catch(() => {})
    queues.set(deviceId, tail)
    void tail.then(() => queues.get(deviceId) === tail && queues.delete(deviceId))
    return run
  }

  /** The device's filter state. After a restart the anchor is rebuilt from its latest accepted row. */
  async function stateFor(deviceId: string): Promise<FilterState<Cand>> {
    let s = states.get(deviceId)
    if (s) return s
    s = { pending: [] }
    // A held chain only lived in memory: whatever is still marked held was never confirmed.
    await db.query(
      "UPDATE positions SET status='rejected', reject_reason='outlier' WHERE device_id=$1 AND status='held'",
      [deviceId],
    )
    const { rows } = await db.query(
      "SELECT ts, lat, lon, accuracy FROM positions WHERE device_id=$1 AND status='accepted' ORDER BY ts DESC LIMIT 1",
      [deviceId],
    )
    if (rows[0]) {
      const p = { ts: rows[0].ts, lat: rows[0].lat, lon: rows[0].lon, accuracy: rows[0].accuracy } as Parsed
      s.anchor = { ts: p.ts.getTime(), lat: p.lat, lon: p.lon, acc: rows[0].accuracy || UNKNOWN_ACCURACY_M, p }
    }
    states.set(deviceId, s)
    return s
  }

  /** Filter a batch (oldest first), store every fix with its status, and return the ones now live. */
  async function judge(deviceId: string, fixes: Parsed[]) {
    const state = await stateFor(deviceId)
    const rows = new Map<number, Row>()
    const live: Parsed[] = []
    const now = Date.now()
    for (const p of fixes) {
      const f: Cand = { ts: p.ts.getTime(), lat: p.lat, lon: p.lon, acc: p.accuracy || UNKNOWN_ACCURACY_M, p }
      const before = state.pending
      const v = ingest(state, f, now, ctx.config.fixFilter)
      if (v.kind === 'reject') rows.set(f.ts, { status: 'rejected', reason: v.reason, update: false })
      else if (v.kind === 'hold') rows.set(f.ts, { status: 'held', reason: null, update: true })
      else
        for (const a of v.fixes) {
          rows.set(a.ts, { status: 'accepted', reason: null, update: true })
          live.push(a.p)
        }
      // Held fixes that dropped out of the chain without being confirmed were noise.
      for (const g of before)
        if (!state.pending.includes(g) && rows.get(g.ts)?.status !== 'accepted')
          rows.set(g.ts, { status: 'rejected', reason: 'outlier', update: true })
    }

    // Idempotent: retried batches hit UNIQUE (device_id, ts) and are skipped.
    await db.query(
      `INSERT INTO positions (device_id, ts, lat, lon, accuracy, speed, battery, source, status, reject_reason, heading)
       SELECT $1, * FROM unnest($2::timestamptz[], $3::float8[], $4::float8[], $5::real[], $6::real[], $7::real[], $8::text[], $9::text[], $10::text[], $11::real[])
       ON CONFLICT (device_id, ts) DO NOTHING`,
      [
        deviceId,
        fixes.map((p) => p.ts),
        fixes.map((p) => p.lat),
        fixes.map((p) => p.lon),
        fixes.map((p) => p.accuracy ?? null),
        fixes.map((p) => p.speed ?? null),
        fixes.map((p) => p.battery ?? null),
        fixes.map((p) => p.source),
        fixes.map((p) => rows.get(p.ts.getTime())?.status ?? 'rejected'),
        fixes.map((p) => rows.get(p.ts.getTime())?.reason ?? null),
        fixes.map((p) => p.heading ?? null),
      ],
    )
    // Fixes held earlier (possibly by a previous request) may have just been confirmed or discarded.
    const upd = [...rows].filter(([, r]) => r.update)
    if (upd.length)
      await db.query(
        `UPDATE positions SET status = u.status, reject_reason = u.reason
         FROM unnest($2::timestamptz[], $3::text[], $4::text[]) AS u(ts, status, reason)
         WHERE device_id = $1 AND positions.ts = u.ts AND positions.status <> u.status`,
        [deviceId, upd.map(([ts]) => new Date(ts)), upd.map(([, r]) => r.status), upd.map(([, r]) => r.reason)],
      )
    const count = (s: Row['status']) => [...rows.values()].filter((r) => r.status === s).length
    return { accepted: live, held: count('held'), rejected: count('rejected') }
  }

  app.post('/v1/positions', { preHandler: requireAuth(db), bodyLimit: 1_048_576 }, async (req) => {
    const auth = req.auth
    const body = z
      .object({
        positions: z.array(position).min(1).max(500),
        location_permission: z.enum(['always', 'while_in_use', 'denied']).optional(),
      })
      .parse(req.body)

    const dev = await db.query(
      'SELECT platform, last_position_at, last_lat, last_lon, last_accuracy, last_speed FROM devices WHERE id = $1',
      [auth.device_id],
    )
    if (dev.rows[0].platform === 'web') throw new HttpError(403, 'forbidden', 'The web app does not share location')
    if (body.location_permission) await updateDevice(ctx, auth, { location_permission: body.location_permission })

    const user = await db.query('SELECT paused_at FROM users WHERE id = $1', [auth.user_id])
    if (user.rows[0].paused_at) return { accepted: 0, paused: true } // paused: drop everything

    // Oldest first (duplicate timestamps keep the first), one batch per device at a time, so uploads are judged in order.
    const fixes = [...new Map(body.positions.map((p) => [p.ts.getTime(), p])).values()].sort(
      (a, b) => a.ts.getTime() - b.ts.getTime(),
    )
    return serially(auth.device_id, async () => {
      const verdicts = await judge(auth.device_id, fixes)
      const live = verdicts.accepted

      for (const p of live) await runGeofences(ctx, auth.circle_id, auth.user_id, p)
      if (live.length) {
        const d = dev.rows[0]
        const prev: Fix | null =
          d.last_position_at && d.last_lat != null
            ? {
                ts: d.last_position_at,
                lat: d.last_lat,
                lon: d.last_lon,
                accuracy: d.last_accuracy,
                speed: d.last_speed,
              }
            : null
        await trackTrips(ctx, auth.circle_id, auth.user_id, prev, live)
        const last = live[live.length - 1]
        await db.query(
          `UPDATE devices SET last_lat=$2, last_lon=$3, last_accuracy=$4, last_speed=$5,
                  last_battery=COALESCE($6, last_battery), last_position_at=$7, last_heading=$8 WHERE id=$1`,
          [
            auth.device_id,
            last.lat,
            last.lon,
            last.accuracy ?? null,
            last.speed ?? null,
            last.battery ?? null,
            last.ts,
            last.heading ?? null,
          ],
        )
        await db.query('UPDATE users SET stale_alerted = false WHERE id = $1', [auth.user_id])
        await broadcastMember(ctx, auth.circle_id, auth.user_id)
      }
      return { accepted: live.length, held: verdicts.held, rejected: verdicts.rejected, paused: false }
    })
  })
}
