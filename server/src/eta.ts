/**
 * Drive time between two points, without any third-party service.
 *
 * Default: straight-line distance, stretched by a detour factor for roads, divided by a speed. The speed is the
 * household's own average over its recent drives (from trips) when there are enough, else a typical speed for the
 * distance. If `ROUTING_URL` points at a self-hosted OSRM-compatible router, the real route is used instead and the
 * estimate is only the fallback when the router is down.
 */
import type { Ctx } from './context.js'
import { haversineM, type Point } from './geofence.js'

export interface Eta {
  minutes: number
  distance_m: number
  method: 'route' | 'estimate'
}

const DETOUR = 1.3 // roads are longer than the crow flies
const MIN_DRIVES = 5 // drives needed before the household's own average speed is trusted
const SPEED_RANGE = [5, 30] as const // m/s clamp for a learned average

/** Typical average speed (m/s) including lights and turns: city streets for short hops, highways for long ones. */
export function defaultSpeed(roadM: number): number {
  return roadM < 10_000 ? 9 : roadM < 50_000 ? 15 : 24
}

/** The pure estimate. `learnedSpeed` (m/s) overrides the default when known. */
export function estimate(a: Point, b: Point, learnedSpeed?: number | null): Eta {
  const road = haversineM(a, b) * DETOUR
  const speed = learnedSpeed ?? defaultSpeed(road)
  return { minutes: Math.max(1, Math.round(road / speed / 60)), distance_m: Math.round(road), method: 'estimate' }
}

/** The household's average driving speed over the last 90 days, or null if there are too few drives. */
async function learnedSpeed(ctx: Ctx, circleId: string): Promise<number | null> {
  const { rows } = await ctx.db.query(
    `SELECT count(*)::int AS n, sum(t.distance_m) AS m, sum(extract(epoch FROM t.ended_at - t.started_at)) AS s
     FROM trips t JOIN memberships mb ON mb.user_id = t.user_id
     WHERE mb.circle_id = $1 AND t.mode = 'drive' AND t.status = 'done' AND t.ended_at > now() - interval '90 days'`,
    [circleId],
  )
  const r = rows[0]
  if (r.n < MIN_DRIVES || !(r.s > 0)) return null
  return Math.min(SPEED_RANGE[1], Math.max(SPEED_RANGE[0], r.m / r.s))
}

/** Ask an OSRM-compatible router (OSRM, Valhalla's OSRM mode, GraphHopper's OSRM-compatible endpoint). */
async function route(url: string, a: Point, b: Point): Promise<Eta | null> {
  try {
    const res = await fetch(
      `${url}/route/v1/driving/${a.lon},${a.lat};${b.lon},${b.lat}?overview=false&alternatives=false`,
      { signal: AbortSignal.timeout(3000) },
    )
    if (!res.ok) return null
    const r = (await res.json()) as { code?: string; routes?: { duration: number; distance: number }[] }
    const best = r.code === 'Ok' ? r.routes?.[0] : undefined
    if (!best) return null
    return {
      minutes: Math.max(1, Math.round(best.duration / 60)),
      distance_m: Math.round(best.distance),
      method: 'route',
    }
  } catch {
    return null // router down or slow: fall back to the estimate
  }
}

export async function driveTime(ctx: Ctx, circleId: string, a: Point, b: Point): Promise<Eta> {
  const url = ctx.config.routingUrl
  return (url && (await route(url, a, b))) || estimate(a, b, await learnedSpeed(ctx, circleId))
}
