import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { requireAdmin, requireAuth } from '../auth.js'
import { HttpError } from '../errors.js'

/** The household timeline (arrivals, departures, alerts) and circle settings. */
export default async function eventRoutes(app: FastifyInstance) {
  const { db, hub } = app.ctx
  const auth = { preHandler: requireAuth(db) }
  const admin = { preHandler: [requireAuth(db), requireAdmin] }
  const COLS = 'id, user_id, place_id, place_name, type, ts'
  const SETTINGS = 'name, retention_days, trip_retention_days, stale_minutes, units'

  // Newest first. Page backwards by passing the last `ts` you saw as `before`.
  app.get('/v1/events', auth, async (req) => {
    const q = z
      .object({
        limit: z.coerce.number().int().min(1).max(200).default(50),
        before: z.coerce.date().optional(),
        user_id: z.string().uuid().optional(),
      })
      .parse(req.query)
    const { rows } = await db.query(
      `SELECT ${COLS} FROM events WHERE circle_id = $1 AND ($2::timestamptz IS NULL OR ts < $2) AND ($3::uuid IS NULL OR user_id = $3)
       ORDER BY ts DESC LIMIT $4`,
      [req.auth.circle_id, q.before ?? null, q.user_id ?? null, q.limit],
    )
    return rows
  })

  // Push notifications link here: the app fetches the real text for an opaque event id.
  app.get<{ Params: { id: string } }>('/v1/events/:id', auth, async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params)
    const { rows } = await db.query(`SELECT ${COLS} FROM events WHERE id = $1 AND circle_id = $2`, [
      id,
      req.auth.circle_id,
    ])
    if (!rows[0]) throw new HttpError(404, 'not_found', 'No such event')
    return rows[0]
  })

  app.get('/v1/settings', auth, async (req) => {
    const { rows } = await db.query(`SELECT ${SETTINGS} FROM circles WHERE id = $1`, [req.auth.circle_id])
    return rows[0]
  })

  app.patch('/v1/settings', admin, async (req) => {
    const body = z
      .object({
        name: z.string().trim().min(1).max(80),
        retention_days: z.number().int().min(1).max(3650),
        trip_retention_days: z.number().int().min(1).max(3650).nullable(), // null = keep forever
        stale_minutes: z.number().int().min(5).max(1440),
        units: z.enum(['metric', 'imperial']), // how clients show distances and speeds
      })
      .partial()
      .parse(req.body)
    const { rows } = await db.query(
      `UPDATE circles SET name = COALESCE($2,name), retention_days = COALESCE($3,retention_days),
         trip_retention_days = CASE WHEN $4 THEN $5 ELSE trip_retention_days END, stale_minutes = COALESCE($6,stale_minutes),
         units = COALESCE($7,units)
       WHERE id = $1 RETURNING ${SETTINGS}`,
      [
        req.auth.circle_id,
        body.name ?? null,
        body.retention_days ?? null,
        'trip_retention_days' in body,
        body.trip_retention_days ?? null,
        body.stale_minutes ?? null,
        body.units ?? null,
      ],
    )
    hub.broadcast(req.auth.circle_id, { type: 'settings.changed' })
    return rows[0]
  })
}
