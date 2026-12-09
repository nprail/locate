import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import {
  createDevice,
  DUMMY_HASH,
  hashPassword,
  passwordNeedsRehash,
  requireAuth,
  sha256,
  verifyPassword,
} from '../auth.js'
import { tx } from '../db.js'
import { HttpError } from '../errors.js'

// Shared request pieces.
export const username = z
  .string()
  .trim()
  .toLowerCase()
  .min(2)
  .max(40)
  .regex(/^[a-z0-9._-]+$/, 'letters, digits . _ - only')
export const password = z.string().min(8).max(200)
const deviceInfo = z.object({
  name: z.string().trim().min(1).max(80).default('Unnamed device'),
  platform: z.enum(['ios', 'android', 'web']),
})
const newAccount = z.object({
  name: z.string().trim().min(1).max(80),
  username,
  password,
  device: deviceInfo,
})

const publicUser = (u: { id: string; name: string; role: string }) => ({ id: u.id, name: u.name, role: u.role })

/** Public routes that mint a device token: first-run setup, login, joining via invite. */
export default async function authRoutes(app: FastifyInstance) {
  const { db, config } = app.ctx
  const strict = { config: { rateLimit: { max: config.authRateLimitMax, timeWindow: '1 minute' } } }

  // Web app boot: should it show setup, and which map style to load?
  app.get('/v1/config', async () => {
    const { rows } = await db.query('SELECT NOT EXISTS (SELECT 1 FROM users) AS needs_setup')
    return { needs_setup: rows[0].needs_setup, map_style_url: config.mapStyleUrl }
  })

  // First run: create the household and its admin. Only works while there are no users.
  app.post('/v1/setup', strict, async (req, reply) => {
    const body = newAccount.extend({ household_name: z.string().trim().min(1).max(80) }).parse(req.body)
    const password_hash = await hashPassword(body.password)
    const result = await tx(db, async (c) => {
      await c.query('LOCK TABLE users IN EXCLUSIVE MODE') // two simultaneous setups can't both win
      if ((await c.query('SELECT 1 FROM users LIMIT 1')).rowCount)
        throw new HttpError(409, 'already_setup', 'Already set up')
      const circle = await c.query('INSERT INTO circles (name) VALUES ($1) RETURNING id', [body.household_name])
      const user = await c.query(
        "INSERT INTO users (name, username, password_hash, role) VALUES ($1,$2,$3,'admin') RETURNING id, name, role",
        [body.name, body.username, password_hash],
      )
      await c.query('INSERT INTO memberships (user_id, circle_id) VALUES ($1,$2)', [user.rows[0].id, circle.rows[0].id])
      return { user: publicUser(user.rows[0]), ...(await createDevice(c, user.rows[0].id, body.device)) }
    })
    return reply.code(201).send(result)
  })

  app.post('/v1/auth/login', strict, async (req) => {
    const body = z.object({ username, password: z.string().max(200), device: deviceInfo }).parse(req.body)
    const { rows } = await db.query('SELECT id, name, role, password_hash FROM users WHERE username = $1', [
      body.username,
    ])
    // Always run a verify so unknown usernames cost the same as wrong passwords.
    const ok = await verifyPassword(body.password, rows[0]?.password_hash ?? DUMMY_HASH)
    if (!rows[0] || !ok) throw new HttpError(401, 'bad_credentials', 'Wrong username or password')
    // Hashes made with older (weaker) settings are upgraded now, while we have the plaintext.
    if (passwordNeedsRehash(rows[0].password_hash))
      await db.query('UPDATE users SET password_hash = $2 WHERE id = $1', [
        rows[0].id,
        await hashPassword(body.password),
      ])
    return { user: publicUser(rows[0]), ...(await createDevice(db, rows[0].id, body.device)) }
  })

  app.post('/v1/auth/logout', { preHandler: requireAuth(db) }, async (req, reply) => {
    await db.query('DELETE FROM devices WHERE id = $1', [req.auth.device_id])
    return reply.code(204).send()
  })

  // Invite links: look one up (so the join page can show the role), then accept it.
  const findInvite = async (token: string) => {
    const { rows } = await db.query(
      'SELECT i.circle_id, i.role, c.name AS household_name FROM invites i JOIN circles c ON c.id = i.circle_id WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()',
      [sha256(token)],
    )
    if (!rows[0]) throw new HttpError(404, 'invite_invalid', 'This invite is invalid, used, or expired')
    return rows[0]
  }

  app.get<{ Params: { token: string } }>('/v1/invites/:token', strict, async (req) => {
    const { role, household_name } = await findInvite(req.params.token)
    return { role, household_name }
  })

  app.post<{ Params: { token: string } }>('/v1/invites/:token/accept', strict, async (req, reply) => {
    const body = newAccount.parse(req.body)
    const password_hash = await hashPassword(body.password)
    const result = await tx(db, async (c) => {
      // Burn the invite first; the UPDATE only matches once, so it is single-use even under races.
      const used = await c.query(
        'UPDATE invites SET used_at = now() WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now() RETURNING circle_id, role',
        [sha256(req.params.token)],
      )
      if (!used.rows[0]) throw new HttpError(404, 'invite_invalid', 'This invite is invalid, used, or expired')
      const taken = await c.query('SELECT 1 FROM users WHERE username = $1', [body.username])
      if (taken.rowCount) throw new HttpError(409, 'username_taken', 'That username is taken')
      const user = await c.query(
        'INSERT INTO users (name, username, password_hash, role) VALUES ($1,$2,$3,$4) RETURNING id, name, role',
        [body.name, body.username, password_hash, used.rows[0].role],
      )
      await c.query('INSERT INTO memberships (user_id, circle_id) VALUES ($1,$2)', [
        user.rows[0].id,
        used.rows[0].circle_id,
      ])
      return {
        user: publicUser(user.rows[0]),
        circle_id: used.rows[0].circle_id,
        ...(await createDevice(c, user.rows[0].id, body.device)),
      }
    })
    app.ctx.hub.broadcast(result.circle_id, { type: 'members.changed' })
    const { circle_id: _, ...out } = result
    return reply.code(201).send(out)
  })
}
