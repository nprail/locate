import { argon2, createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import type { FastifyReply, FastifyRequest } from 'fastify'
import type { Db } from './db.js'
import { HttpError } from './errors.js'

export type Role = 'admin' | 'member' | 'child'

export interface Auth {
  user_id: string
  name: string
  role: Role
  circle_id: string
  device_id: string
}

declare module 'fastify' {
  interface FastifyRequest {
    auth: Auth
  }
}

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')
export const newToken = (prefix = 'hl_') => prefix + randomBytes(32).toString('base64url')

// --- passwords: argon2id (node:crypto, Node 24+), stored as a self-describing PHC string ---
//   $argon2id$v=19$m=65536,t=3,p=1$<salt>$<hash>   (base64, unpadded)
// The parameters live in the string, so they can be raised later: old hashes keep verifying and are
// upgraded the next time that user logs in (see passwordNeedsRehash).

export interface Argon2Params {
  memory: number // KiB
  passes: number
  parallelism: number
}
/** Above OWASP's minimum for argon2id (19 MiB, t=2, p=1). Each login briefly uses `memory`. */
export const PASSWORD_PARAMS: Argon2Params = { memory: 65536, passes: 3, parallelism: 1 }
const SALT_BYTES = 16
const HASH_BYTES = 32

const argon2Async = promisify(argon2)
const b64 = (b: Buffer) => b.toString('base64').replace(/=+$/, '')
const derive = async (pw: string, salt: Buffer, p: Argon2Params) =>
  (await argon2Async('argon2id', {
    message: pw,
    nonce: salt,
    memory: p.memory,
    passes: p.passes,
    parallelism: p.parallelism,
    tagLength: HASH_BYTES,
  })) as Buffer
const phc = ({ memory: m, passes: t, parallelism: p }: Argon2Params, salt: Buffer, hash: Buffer) =>
  `$argon2id$v=19$m=${m},t=${t},p=${p}$${b64(salt)}$${b64(hash)}`

const PHC = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/
function parse(stored: string) {
  const m = PHC.exec(stored)
  if (!m) return null
  const params = { memory: +m[1], passes: +m[2], parallelism: +m[3] }
  return { params, salt: Buffer.from(m[4], 'base64'), hash: Buffer.from(m[5], 'base64') }
}

export async function hashPassword(pw: string, params: Argon2Params = PASSWORD_PARAMS): Promise<string> {
  const salt = randomBytes(SALT_BYTES)
  return phc(params, salt, await derive(pw, salt, params))
}

/** Used when the username doesn't exist, so unknown users cost the same as wrong passwords. */
export const DUMMY_HASH = phc(PASSWORD_PARAMS, Buffer.alloc(SALT_BYTES), Buffer.alloc(HASH_BYTES))

export async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  const h = parse(stored)
  if (!h) return false
  const actual = await derive(pw, h.salt, h.params)
  return h.hash.length === actual.length && timingSafeEqual(h.hash, actual)
}

/** True when the stored hash was made with different (older) settings than we use now. */
export function passwordNeedsRehash(stored: string): boolean {
  const h = parse(stored)
  const now = PASSWORD_PARAMS
  return (
    !h || h.params.memory !== now.memory || h.params.passes !== now.passes || h.params.parallelism !== now.parallelism
  )
}

// --- devices & bearer tokens ---

/** Create a device row and return its (only ever shown once) bearer token. */
export async function createDevice(
  db: Pick<Db, 'query'>,
  userId: string,
  device: { name: string; platform: 'ios' | 'android' | 'web' },
) {
  const token = newToken()
  const { rows } = await db.query(
    'INSERT INTO devices (user_id, name, platform, token_hash) VALUES ($1,$2,$3,$4) RETURNING id',
    [userId, device.name, device.platform, sha256(token)],
  )
  return { token, device_id: rows[0].id as string }
}

/** Resolve a bearer token to an Auth, or null. Bumps device.last_seen at most once a minute. */
export async function authenticateToken(db: Db, token: string): Promise<Auth | null> {
  const { rows } = await db.query(
    `UPDATE devices d SET last_seen = CASE WHEN d.last_seen < now() - interval '1 minute' THEN now() ELSE d.last_seen END
     FROM users u JOIN memberships m ON m.user_id = u.id
     WHERE d.token_hash = $1 AND u.id = d.user_id
     RETURNING u.id AS user_id, u.name, u.role, m.circle_id, d.id AS device_id`,
    [sha256(token)],
  )
  return rows[0] ?? null
}

/** Fastify preHandler: requires `Authorization: Bearer <token>`. */
export function requireAuth(db: Db) {
  return async (req: FastifyRequest) => {
    const m = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')
    const auth = m && (await authenticateToken(db, m[1]))
    if (!auth) throw new HttpError(401, 'unauthorized', 'Missing or invalid token')
    req.auth = auth
  }
}

export async function requireAdmin(req: FastifyRequest, _reply: FastifyReply) {
  if (req.auth.role !== 'admin') throw new HttpError(403, 'forbidden', 'Admin only')
}
