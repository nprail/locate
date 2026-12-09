import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { requireAdmin, requireAuth } from '../auth.js'
import { HttpError } from '../errors.js'
import { broadcastMember } from '../members.js'

const place = z.object({
  name: z.string().trim().min(1).max(80),
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  radius_m: z.number().int().min(25).max(5000),
})

/** Named circular geofences. Anyone can read; admins manage. */
export default async function placeRoutes(app: FastifyInstance) {
  const ctx = app.ctx
  const { db } = ctx
  const auth = { preHandler: requireAuth(db) }
  const admin = { preHandler: [requireAuth(db), requireAdmin] }
  const COLS = 'id, name, lat, lon, radius_m'

  // After a place is created or moved, record who is already inside it *silently*, so
  // that creating "Home" while everyone is home doesn't fire a round of arrive alerts.
  async function reseedPresence(placeId: string, circleId: string) {
    await db.query('DELETE FROM place_presence WHERE place_id = $1', [placeId])
    await db.query(
      `INSERT INTO place_presence (user_id, place_id, inside)
       SELECT u.id, p.id, true
       FROM places p, users u JOIN memberships m ON m.user_id = u.id,
            LATERAL (SELECT last_lat, last_lon FROM devices WHERE user_id = u.id AND last_position_at IS NOT NULL
                     ORDER BY last_position_at DESC LIMIT 1) d
       WHERE p.id = $1 AND m.circle_id = p.circle_id
         AND 2 * 6371008.8 * asin(sqrt(
               power(sin(radians(d.last_lat - p.lat) / 2), 2) +
               cos(radians(p.lat)) * cos(radians(d.last_lat)) * power(sin(radians(d.last_lon - p.lon) / 2), 2)
             )) <= p.radius_m`,
      [placeId],
    )
    const { rows } = await db.query('SELECT user_id FROM place_presence WHERE place_id = $1', [placeId])
    for (const r of rows) await broadcastMember(ctx, circleId, r.user_id)
  }

  app.get('/v1/places', auth, async (req) => {
    const { rows } = await db.query(`SELECT ${COLS} FROM places WHERE circle_id = $1 ORDER BY name`, [
      req.auth.circle_id,
    ])
    return rows
  })

  app.post('/v1/places', admin, async (req, reply) => {
    const p = place.parse(req.body)
    const { rows } = await db.query(
      `INSERT INTO places (circle_id, name, lat, lon, radius_m) VALUES ($1,$2,$3,$4,$5) RETURNING ${COLS}`,
      [req.auth.circle_id, p.name, p.lat, p.lon, p.radius_m],
    )
    await reseedPresence(rows[0].id, req.auth.circle_id)
    ctx.hub.broadcast(req.auth.circle_id, { type: 'places.changed' })
    return reply.code(201).send(rows[0])
  })

  app.patch<{ Params: { id: string } }>('/v1/places/:id', admin, async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params)
    const p = place.partial().parse(req.body)
    const { rows } = await db.query(
      `UPDATE places SET name = COALESCE($3,name), lat = COALESCE($4,lat), lon = COALESCE($5,lon), radius_m = COALESCE($6,radius_m)
       WHERE id = $1 AND circle_id = $2 RETURNING ${COLS}`,
      [id, req.auth.circle_id, p.name ?? null, p.lat ?? null, p.lon ?? null, p.radius_m ?? null],
    )
    if (!rows[0]) throw new HttpError(404, 'not_found', 'No such place')
    await reseedPresence(id, req.auth.circle_id)
    ctx.hub.broadcast(req.auth.circle_id, { type: 'places.changed' })
    return rows[0]
  })

  app.delete<{ Params: { id: string } }>('/v1/places/:id', admin, async (req, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params)
    const { rowCount } = await db.query('DELETE FROM places WHERE id = $1 AND circle_id = $2', [id, req.auth.circle_id])
    if (!rowCount) throw new HttpError(404, 'not_found', 'No such place')
    ctx.hub.broadcast(req.auth.circle_id, { type: 'places.changed' })
    return reply.code(204).send()
  })
}
