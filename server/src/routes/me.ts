import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { hashPassword, requireAuth, verifyPassword } from '../auth.js'
import { HttpError } from '../errors.js'
import { broadcastMember, getMember, updateDevice } from '../members.js'
import { recordEvent } from '../notify.js'
import { password } from './auth.js'

/** Everything about "me": profile, sharing pause, and my devices. */
export default async function meRoutes(app: FastifyInstance) {
  const ctx = app.ctx
  const { db } = ctx
  const auth = { preHandler: requireAuth(db) }

  app.get('/v1/me', auth, async (req) => ({
    ...(await getMember(ctx, req.auth.circle_id, req.auth.user_id)),
    device_id: req.auth.device_id,
  }))

  app.patch('/v1/me', auth, async (req, reply) => {
    const body = z
      .object({
        name: z.string().trim().min(1).max(80).optional(),
        current_password: z.string().max(200).optional(),
        new_password: password.optional(),
      })
      .parse(req.body)
    if (body.new_password) {
      const { rows } = await db.query('SELECT password_hash FROM users WHERE id = $1', [req.auth.user_id])
      if (!body.current_password || !(await verifyPassword(body.current_password, rows[0].password_hash)))
        throw new HttpError(403, 'bad_credentials', 'Current password is wrong')
      await db.query('UPDATE users SET password_hash = $2 WHERE id = $1', [
        req.auth.user_id,
        await hashPassword(body.new_password),
      ])
    }
    if (body.name) await db.query('UPDATE users SET name = $2 WHERE id = $1', [req.auth.user_id, body.name])
    await broadcastMember(ctx, req.auth.circle_id, req.auth.user_id)
    return reply.code(204).send()
  })

  // Pause or resume sharing. A child pausing alerts the admins; adults just show as paused.
  app.put('/v1/me/sharing', auth, async (req) => {
    const { paused } = z.object({ paused: z.boolean() }).parse(req.body)
    const { rows } = await db.query(
      `UPDATE users SET paused_at = CASE WHEN $2 THEN COALESCE(paused_at, now()) END, stale_alerted = false
       WHERE id = $1 RETURNING (SELECT paused_at IS NOT NULL FROM users WHERE id = $1) AS was_paused`,
      [req.auth.user_id, paused],
    )
    if (rows[0].was_paused !== paused) {
      await recordEvent(ctx, {
        circle_id: req.auth.circle_id,
        user_id: req.auth.user_id,
        type: paused ? 'paused' : 'resumed',
        audience: req.auth.role === 'child' ? 'admins' : 'none',
      })
    }
    await broadcastMember(ctx, req.auth.circle_id, req.auth.user_id)
    return getMember(ctx, req.auth.circle_id, req.auth.user_id)
  })

  // The calling device reports its push token, location permission, or new name.
  app.patch('/v1/devices/me', auth, async (req, reply) => {
    const body = z
      .object({
        name: z.string().trim().min(1).max(80),
        location_permission: z.enum(['always', 'while_in_use', 'denied']),
        push_provider: z.enum(['apns', 'fcm']).nullable(),
        push_target: z.string().min(1).max(4096).nullable(),
      })
      .partial()
      .parse(req.body)
    await updateDevice(ctx, req.auth, body)
    return reply.code(204).send()
  })

  app.get('/v1/devices', auth, async (req) => {
    const { rows } = await db.query(
      `SELECT id, name, platform, location_permission, last_seen, created_at, id = $2 AS current
       FROM devices WHERE user_id = $1 ORDER BY created_at`,
      [req.auth.user_id, req.auth.device_id],
    )
    return rows
  })

  // Revoke a device token. Admins may revoke anyone's (e.g. a lost phone).
  app.delete<{ Params: { id: string } }>('/v1/devices/:id', auth, async (req, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params)
    const { rowCount } = await db.query(`DELETE FROM devices WHERE id = $1 AND ($3 OR user_id = $2)`, [
      id,
      req.auth.user_id,
      req.auth.role === 'admin',
    ])
    if (!rowCount) throw new HttpError(404, 'not_found', 'No such device')
    return reply.code(204).send()
  })
}
