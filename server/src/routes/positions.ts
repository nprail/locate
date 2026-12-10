import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { requireAuth } from '../auth.js'
import type { Ctx } from '../context.js'
import { haversineM, nextInside } from '../geofence.js'
import { broadcastMember, updateDevice } from '../members.js'
import { recordEvent } from '../notify.js'
import { trackTrips, type Fix } from '../trips.js'
import { HttpError } from '../errors.js'

const position = z.object({
  ts: z.coerce.date(),
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  accuracy: z.number().min(0).max(100000).nullish(),
  speed: z.number().min(0).max(1000).nullish(), // m/s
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

/** Position ingest: phones upload batches (the offline queue drains here). */
export default async function positionRoutes(app: FastifyInstance) {
  const ctx = app.ctx
  const { db } = ctx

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

    // Oldest first; discard fixes from the future (bad clocks).
    const maxTs = Date.now() + 5 * 60_000
    const fixes = body.positions.filter((p) => p.ts.getTime() <= maxTs).sort((a, b) => a.ts.getTime() - b.ts.getTime())
    if (!fixes.length) return { accepted: 0, paused: false }

    // Idempotent: retried batches hit UNIQUE (device_id, ts) and are skipped.
    await db.query(
      `INSERT INTO positions (device_id, ts, lat, lon, accuracy, speed, battery, source)
       SELECT $1, * FROM unnest($2::timestamptz[], $3::float8[], $4::float8[], $5::real[], $6::real[], $7::real[], $8::text[])
       ON CONFLICT (device_id, ts) DO NOTHING`,
      [
        auth.device_id,
        fixes.map((p) => p.ts),
        fixes.map((p) => p.lat),
        fixes.map((p) => p.lon),
        fixes.map((p) => p.accuracy ?? null),
        fixes.map((p) => p.speed ?? null),
        fixes.map((p) => p.battery ?? null),
        fixes.map((p) => p.source),
      ],
    )

    // Only fixes newer than what we already processed drive geofences and the "current" position.
    const since: Date | null = dev.rows[0].last_position_at
    const fresh = fixes.filter((p) => !since || p.ts > since)
    for (const p of fresh) await runGeofences(ctx, auth.circle_id, auth.user_id, p)
    if (fresh.length) {
      const d = dev.rows[0]
      const prev: Fix | null =
        d.last_position_at && d.last_lat != null
          ? { ts: d.last_position_at, lat: d.last_lat, lon: d.last_lon, accuracy: d.last_accuracy, speed: d.last_speed }
          : null
      await trackTrips(ctx, auth.circle_id, auth.user_id, prev, fresh)
    }
    if (fresh.length) {
      const last = fresh[fresh.length - 1]
      await db.query(
        `UPDATE devices SET last_lat=$2, last_lon=$3, last_accuracy=$4, last_speed=$5,
                last_battery=COALESCE($6, last_battery), last_position_at=$7 WHERE id=$1`,
        [auth.device_id, last.lat, last.lon, last.accuracy ?? null, last.speed ?? null, last.battery ?? null, last.ts],
      )
      await db.query('UPDATE users SET stale_alerted = false WHERE id = $1', [auth.user_id])
      await broadcastMember(ctx, auth.circle_id, auth.user_id)
    }
    return { accepted: fixes.length, paused: false }
  })
}
