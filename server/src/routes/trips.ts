import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { requireAuth } from '../auth.js'
import { HttpError } from '../errors.js'
import { livePath, publicTrip, tripCols } from '../trips.js'

/** Trips (see src/trips.ts). Like history, they are open to every member: everyone sees everyone. */
export default async function tripRoutes(app: FastifyInstance) {
  const { db } = app.ctx
  const auth = { preHandler: requireAuth(db) }
  const COLS = tripCols('t')

  // Newest first; page backwards by passing the last `started_at` you saw as `before`.
  app.get('/v1/trips', auth, async (req) => {
    const q = z
      .object({
        limit: z.coerce.number().int().min(1).max(200).default(50),
        before: z.coerce.date().optional(),
        user_id: z.string().uuid().optional(),
      })
      .parse(req.query)
    const { rows } = await db.query(
      `SELECT ${COLS} FROM trips t JOIN memberships m ON m.user_id = t.user_id AND m.circle_id = $1
       WHERE t.status <> 'candidate' AND ($2::timestamptz IS NULL OR t.started_at < $2) AND ($3::uuid IS NULL OR t.user_id = $3)
       ORDER BY t.started_at DESC LIMIT $4`,
      [req.auth.circle_id, q.before ?? null, q.user_id ?? null, q.limit],
    )
    return rows.map(publicTrip)
  })

  // One trip with its path, as [lat, lon] pairs. Done trips store theirs; an active one is built from raw positions.
  app.get<{ Params: { id: string } }>('/v1/trips/:id', auth, async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params)
    const { rows } = await db.query(
      `SELECT ${COLS}, t.path, t.last_ts FROM trips t JOIN memberships m ON m.user_id = t.user_id AND m.circle_id = $2
       WHERE t.id = $1 AND t.status <> 'candidate'`,
      [id, req.auth.circle_id],
    )
    const r = rows[0]
    if (!r) throw new HttpError(404, 'not_found', 'No such trip')
    const path = r.path ?? (await livePath(app.ctx, r.user_id, r.started_at, r.last_ts))
    return { ...publicTrip(r), path }
  })
}
