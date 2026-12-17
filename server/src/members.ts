import type { Auth } from './auth.js'
import type { Ctx } from './context.js'
import { HttpError } from './errors.js'
import { recordEvent } from './notify.js'

/** The public view of a member, as returned by GET /v1/members and pushed over WebSocket. */
export async function listMembers(ctx: Ctx, circleId: string, userId?: string) {
  const { rows } = await ctx.db.query(
    `SELECT u.id, u.name, u.role, u.paused_at, c.stale_minutes, av.updated_at AS avatar_at,
            ld.last_lat, ld.last_lon, ld.last_accuracy, ld.last_speed, ld.last_heading, ld.last_battery, ld.last_position_at,
            pd.location_permission,
            (SELECT started_at FROM trips t WHERE t.user_id = u.id AND t.status = 'active') AS trip_since,
            ARRAY(SELECT place_id FROM place_presence pp WHERE pp.user_id = u.id AND pp.inside) AS place_ids
     FROM users u
     JOIN memberships m ON m.user_id = u.id AND m.circle_id = $1
     JOIN circles c ON c.id = m.circle_id
     LEFT JOIN avatars av ON av.user_id = u.id
     LEFT JOIN LATERAL (SELECT * FROM devices WHERE user_id = u.id AND last_position_at IS NOT NULL
                        ORDER BY last_position_at DESC LIMIT 1) ld ON true
     LEFT JOIN LATERAL (SELECT location_permission FROM devices WHERE user_id = u.id AND platform <> 'web'
                        ORDER BY last_seen DESC LIMIT 1) pd ON true
     WHERE ($2::uuid IS NULL OR u.id = $2)
     ORDER BY u.created_at`,
    [circleId, userId ?? null],
  )
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    role: r.role,
    paused_at: r.paused_at,
    avatar_at: r.avatar_at, // when the profile photo last changed (null = none); also the cache key for GET /v1/members/:id/avatar
    location_permission: r.location_permission,
    place_ids: r.place_ids,
    trip_since: r.trip_since, // set while the person is on a trip
    // Silent for longer than the circle's threshold (a paused user is silent on purpose).
    stale:
      !r.paused_at &&
      r.last_position_at != null &&
      Date.now() - r.last_position_at.getTime() > r.stale_minutes * 60_000,
    location:
      r.last_position_at == null
        ? null
        : {
            lat: r.last_lat,
            lon: r.last_lon,
            accuracy: r.last_accuracy,
            speed: r.last_speed,
            heading: r.last_heading, // degrees clockwise from north; null when the phone had no course
            battery: r.last_battery,
            at: r.last_position_at,
          },
  }))
}

export async function getMember(ctx: Ctx, circleId: string, userId: string) {
  const [member] = await listMembers(ctx, circleId, userId)
  if (!member) throw new HttpError(404, 'not_found', 'No such member')
  return member
}

/** Push the member's fresh state to every connected client. */
export async function broadcastMember(ctx: Ctx, circleId: string, userId: string) {
  ctx.hub.broadcast(circleId, { type: 'member.updated', member: await getMember(ctx, circleId, userId) })
}

export interface DeviceUpdate {
  name?: string
  location_permission?: 'always' | 'while_in_use' | 'denied'
  push_provider?: 'apns' | 'fcm' | null
  push_target?: string | null
}

/** Update the calling device. Alerts the household if location permission was just revoked. */
export async function updateDevice(ctx: Ctx, auth: Auth, u: DeviceUpdate) {
  const has = (k: keyof DeviceUpdate) => u[k] !== undefined
  const { rows } = await ctx.db.query(
    `UPDATE devices d SET
       name = COALESCE($2, d.name),
       location_permission = COALESCE($3, d.location_permission),
       push_provider = CASE WHEN $4 THEN $5 ELSE d.push_provider END,
       push_target = CASE WHEN $4 THEN $6 ELSE d.push_target END
     FROM devices old WHERE d.id = $1 AND old.id = d.id
     RETURNING old.location_permission AS before, d.location_permission AS after`,
    [
      auth.device_id,
      u.name ?? null,
      u.location_permission ?? null,
      has('push_target'),
      u.push_provider ?? null,
      u.push_target ?? null,
    ],
  )
  const { before, after } = rows[0]
  if (before === 'always' && after !== 'always') {
    await recordEvent(ctx, {
      circle_id: auth.circle_id,
      user_id: auth.user_id,
      type: 'permission_revoked',
      audience: 'others',
    })
  }
  if (before !== after) await broadcastMember(ctx, auth.circle_id, auth.user_id)
}
