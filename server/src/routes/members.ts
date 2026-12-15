import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { newToken, requireAdmin, requireAuth, sha256 } from '../auth.js'
import { HttpError } from '../errors.js'
import { driveTime } from '../eta.js'
import { getMember, listMembers } from '../members.js'

const id = z.object({ id: z.string().uuid() })
const role = z.enum(['admin', 'member', 'child'])

/** Household members, invites (admin), and position history. */
export default async function memberRoutes(app: FastifyInstance) {
  const ctx = app.ctx
  const { db, config } = ctx
  const auth = { preHandler: requireAuth(db) }
  const admin = { preHandler: [requireAuth(db), requireAdmin] }

  app.get('/v1/members', auth, async (req) => listMembers(ctx, req.auth.circle_id))

  // Drive time from one member (default: the caller) to another. Everyone sees everyone, so any member may ask.
  app.get<{ Params: { id: string } }>('/v1/members/:id/eta', auth, async (req) => {
    const { id: toId } = id.parse(req.params)
    const q = z.object({ from: z.string().uuid().optional() }).parse(req.query)
    const fromId = q.from ?? req.auth.user_id
    if (fromId === toId) throw new HttpError(400, 'invalid_request', 'Pick two different people')
    const [from, to] = await Promise.all([
      getMember(ctx, req.auth.circle_id, fromId),
      getMember(ctx, req.auth.circle_id, toId),
    ])
    if (!from.location || !to.location) throw new HttpError(404, 'no_location', 'No location for one of them yet')
    return { from: fromId, to: toId, ...(await driveTime(ctx, req.auth.circle_id, from.location, to.location)) }
  })

  // A member's profile photo. Needs the bearer token, so clients fetch it with auth and cache it by `avatar_at`.
  app.get<{ Params: { id: string } }>('/v1/members/:id/avatar', auth, async (req, reply) => {
    const { id: userId } = id.parse(req.params)
    const { rows } = await db.query(
      `SELECT a.content_type, a.image FROM avatars a JOIN memberships m ON m.user_id = a.user_id
       WHERE a.user_id = $1 AND m.circle_id = $2`,
      [userId, req.auth.circle_id],
    )
    if (!rows[0]) throw new HttpError(404, 'not_found', 'No profile photo')
    return reply
      .header('content-type', rows[0].content_type)
      .header('cache-control', 'private, max-age=31536000, immutable') // every client adds ?v=<avatar_at>, so a new photo is a new URL
      .send(rows[0].image)
  })

  app.patch<{ Params: { id: string } }>('/v1/members/:id', admin, async (req, reply) => {
    const { id: userId } = id.parse(req.params)
    const body = z
      .object({ name: z.string().trim().min(1).max(80), role })
      .partial()
      .parse(req.body)
    if (body.role && userId === req.auth.user_id)
      throw new HttpError(400, 'invalid_request', "You can't change your own role")
    const { rowCount } = await db.query(
      `UPDATE users u SET name = COALESCE($2, u.name), role = COALESCE($3, u.role)
       FROM memberships m WHERE u.id = $1 AND m.user_id = u.id AND m.circle_id = $4`,
      [userId, body.name ?? null, body.role ?? null, req.auth.circle_id],
    )
    if (!rowCount) throw new HttpError(404, 'not_found', 'No such member')
    ctx.hub.broadcast(req.auth.circle_id, { type: 'members.changed' })
    return reply.code(204).send()
  })

  // Removing a member deletes their devices, positions and events (cascade).
  app.delete<{ Params: { id: string } }>('/v1/members/:id', admin, async (req, reply) => {
    const { id: userId } = id.parse(req.params)
    if (userId === req.auth.user_id) throw new HttpError(400, 'invalid_request', "You can't remove yourself")
    const { rowCount } = await db.query(
      'DELETE FROM users u USING memberships m WHERE u.id = $1 AND m.user_id = u.id AND m.circle_id = $2',
      [userId, req.auth.circle_id],
    )
    if (!rowCount) throw new HttpError(404, 'not_found', 'No such member')
    ctx.hub.broadcast(req.auth.circle_id, { type: 'members.changed' })
    return reply.code(204).send()
  })

  // Everyone sees everyone, so history is open to all members. Oldest first, for drawing a trail.
  app.get<{ Params: { id: string } }>('/v1/members/:id/history', auth, async (req) => {
    const { id: userId } = id.parse(req.params)
    const q = z
      .object({
        from: z.coerce.date().default(() => new Date(Date.now() - 24 * 3600_000)),
        to: z.coerce.date().default(() => new Date()),
        limit: z.coerce.number().int().min(1).max(20000).default(5000),
      })
      .parse(req.query)
    const { rows } = await db.query(
      `SELECT p.ts, p.lat, p.lon, p.accuracy, p.speed, p.battery
       FROM positions p JOIN devices d ON d.id = p.device_id JOIN memberships m ON m.user_id = d.user_id
       WHERE d.user_id = $1 AND m.circle_id = $2 AND p.status = 'accepted' AND p.ts BETWEEN $3 AND $4
       ORDER BY p.ts LIMIT $5`,
      [userId, req.auth.circle_id, q.from, q.to, q.limit],
    )
    return rows
  })

  // Invites are single-use and expire. The raw token is only shown here, once; we store its hash.
  app.post('/v1/invites', admin, async (req, reply) => {
    const body = z.object({ role: role.default('member') }).parse(req.body ?? {})
    const token = newToken('inv_')
    const expires_at = new Date(Date.now() + config.inviteTtlHours * 3600_000)
    await db.query(
      'INSERT INTO invites (token_hash, circle_id, role, created_by, expires_at) VALUES ($1,$2,$3,$4,$5)',
      [sha256(token), req.auth.circle_id, body.role, req.auth.user_id, expires_at],
    )
    return reply.code(201).send({ token, role: body.role, expires_at, url: `${config.publicUrl}/join/${token}` })
  })
}
