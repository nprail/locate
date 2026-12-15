/**
 * Trip detection. Trips are derived on the server from position fixes, so the apps need no extra
 * logic. The detector (`advance`/`runBatch`) is pure; `trackTrips` and `closeIdleTrips` do the I/O.
 *
 * A trip starts when two consecutive fixes are moving, ends after `STILL_MS` of standing still
 * (or after `GAP_MS` of silence), and is dropped if it is shorter than `MIN_DISTANCE_M` / `MIN_DURATION_MS`.
 */
import type { PoolClient } from 'pg'
import type { Ctx } from './context.js'
import { tx } from './db.js'
import { haversineM, MAX_ACCURACY_M, type Point } from './geofence.js'
import { broadcastMember } from './members.js'

export const TRIP = {
  MOVING_MS: 1.5, // m/s: brisk walk and faster counts as moving
  STILL_MS: 5 * 60_000, // standing still this long ends a trip (red lights are far shorter)
  GAP_MS: 10 * 60_000, // no fix for this long ends an open trip, and bridges nothing
  MIN_DISTANCE_M: 400,
  MIN_DURATION_MS: 2 * 60_000,
  STEP_MIN_M: 10, // smaller hops are GPS jitter and add no distance
  DERIVE_MAX_DT_MS: 180_000, // derive speed from two fixes only if they're this close in time
  PATH_MAX_POINTS: 400,
  PATH_TOLERANCE_M: 12,
}

export type Mode = 'walk' | 'bike' | 'drive'

export interface Fix extends Point {
  ts: Date
  accuracy?: number | null
  speed?: number | null // m/s
}

/** A trip in progress. `candidate` means one moving fix so far: it is dropped if the next one is slow. */
export interface Open {
  status: 'candidate' | 'active'
  startedAt: Date
  start: Point
  last: Fix
  distanceM: number
  maxSpeed: number
  still: Fix | null // first fix of the current stop, if stopped
}

export interface Finished {
  startedAt: Date
  endedAt: Date
  start: Point
  end: Point
  distanceM: number
  maxSpeed: number
  mode: Mode
}

/** Rough mode from average and peak speed. Speed alone can't tell a bus from a bike; this is a label, not a fact. */
export function modeOf(distanceM: number, durationMs: number, maxSpeed: number): Mode {
  const avg = durationMs > 0 ? distanceM / (durationMs / 1000) : 0
  if (maxSpeed > 12) return 'drive'
  return avg < 2.5 ? 'walk' : avg < 6.5 ? 'bike' : 'drive'
}

/** Close a trip at `end`. Null if it was too short to count. */
export function finish(o: Open, end: Fix): Finished | null {
  const duration = end.ts.getTime() - o.startedAt.getTime()
  if (o.distanceM < TRIP.MIN_DISTANCE_M || duration < TRIP.MIN_DURATION_MS) return null
  return {
    startedAt: o.startedAt,
    endedAt: end.ts,
    start: o.start,
    end,
    distanceM: o.distanceM,
    maxSpeed: o.maxSpeed,
    mode: modeOf(o.distanceM, duration, o.maxSpeed),
  }
}

/** Speed of a fix: as reported, else derived from the previous fix. */
function speedOf(prev: Fix | null, p: Fix): number {
  if (p.speed != null) return p.speed
  if (!prev) return 0
  const dt = p.ts.getTime() - prev.ts.getTime()
  return dt > 0 && dt <= TRIP.DERIVE_MAX_DT_MS ? haversineM(prev, p) / (dt / 1000) : 0
}

const trusted = (p: Fix) => (p.accuracy ?? 0) <= MAX_ACCURACY_M
const grow = (o: Open, p: Fix, speed: number): Open => {
  const step = haversineM(o.last, p)
  return {
    ...o,
    last: p,
    distanceM: o.distanceM + (step >= TRIP.STEP_MIN_M ? step : 0),
    maxSpeed: Math.max(o.maxSpeed, speed),
  }
}

export interface Step {
  open: Open | null
  /** Set when an active trip ended on this fix; `finished` is null if it was too short to keep. */
  closed: { finished: Finished | null } | null
  /** `open` is the same trip as the one passed in (promoted or extended), not a new or dropped one. */
  continued: boolean
}

/** Feed one fix (in time order) to the detector. `prev` is the fix before it, if any. */
export function advance(open: Open | null, prev: Fix | null, p: Fix): Step {
  if (!trusted(p)) return { open, closed: null, continued: open != null }
  const speed = speedOf(prev, p)
  const moving = speed >= TRIP.MOVING_MS

  if (open && p.ts.getTime() - open.last.ts.getTime() > TRIP.GAP_MS) {
    // Silence: the old trip ended where we last saw it, and this fix starts afresh.
    const closed = open.status === 'active' ? { finished: finish(open, open.still ?? open.last) } : null
    return { ...advance(null, prev, p), closed }
  }
  if (!open) {
    if (!moving) return { open: null, closed: null, continued: false }
    const from = prev && p.ts.getTime() - prev.ts.getTime() <= TRIP.GAP_MS ? prev : p
    const base: Open = {
      status: 'candidate',
      startedAt: from.ts,
      start: from,
      last: from,
      distanceM: 0,
      maxSpeed: 0,
      still: null,
    }
    return { open: grow(base, p, speed), closed: null, continued: false }
  }
  if (open.status === 'candidate') {
    return moving
      ? { open: { ...grow(open, p, speed), status: 'active' }, closed: null, continued: true }
      : { open: null, closed: null, continued: false }
  }
  // active
  let next = grow(open, p, speed)
  if (moving) next = { ...next, still: null }
  else {
    next = { ...next, still: open.still ?? p }
    if (p.ts.getTime() - next.still!.ts.getTime() >= TRIP.STILL_MS)
      return { open: null, closed: { finished: finish(next, next.still!) }, continued: false }
  }
  return { open: next, closed: null, continued: true }
}

export interface BatchResult {
  open: Open | null
  /** Trips that ended during the batch, oldest first. `fromExisting`: it is the trip that was open before the batch. */
  closed: { finished: Finished | null; fromExisting: boolean }[]
  /** The open trip passed in is still the open one (so its row can be updated in place). */
  existingAlive: boolean
}

/** Run a time-ordered batch of fixes through the detector. */
export function runBatch(start: Open | null, prev: Fix | null, fixes: Fix[]): BatchResult {
  let open = start
  let isOriginal = start != null // is `open` still the trip whose row exists in the database?
  const closed: BatchResult['closed'] = []
  for (const p of fixes) {
    const step = advance(open, prev, p)
    if (step.closed) {
      closed.push({ ...step.closed, fromExisting: isOriginal })
      isOriginal = false
    } else if (open && !step.continued) isOriginal = false // a candidate was dropped or replaced
    open = step.open
    if (trusted(p)) prev = p
  }
  return { open, closed, existingAlive: isOriginal && open != null }
}

/** Douglas-Peucker on a local flat projection. Returns [lat, lon] pairs, keeping the ends. */
export function simplify(points: Point[], toleranceM: number, maxPoints: number): [number, number][] {
  if (points.length <= 2) return points.map((p) => [round(p.lat), round(p.lon)])
  const lat0 = points[0].lat
  const k = Math.cos((lat0 * Math.PI) / 180)
  const xy = points.map((p) => [p.lon * 111320 * k, p.lat * 110574])
  let tol = toleranceM
  for (;;) {
    const keep = new Uint8Array(points.length)
    keep[0] = keep[points.length - 1] = 1
    const stack: [number, number][] = [[0, points.length - 1]]
    while (stack.length) {
      const [a, b] = stack.pop()!
      let worst = -1
      let dmax = tol
      for (let i = a + 1; i < b; i++) {
        const d = segDist(xy[i], xy[a], xy[b])
        if (d > dmax) ((dmax = d), (worst = i))
      }
      if (worst >= 0) {
        keep[worst] = 1
        stack.push([a, worst], [worst, b])
      }
    }
    const out = points.filter((_, i) => keep[i]).map((p): [number, number] => [round(p.lat), round(p.lon)])
    if (out.length <= maxPoints) return out
    tol *= 2
  }
}
const round = (n: number) => Math.round(n * 1e5) / 1e5
function segDist(p: number[], a: number[], b: number[]): number {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const len2 = dx * dx + dy * dy
  const t = len2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2)) : 0
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy))
}

// --- persistence ----------------------------------------------------------------------------

interface Row {
  id: string
  status: 'candidate' | 'active' | 'done'
  started_at: Date
  start_lat: number
  start_lon: number
  last_ts: Date
  last_lat: number
  last_lon: number
  distance_m: number
  max_speed: number
  still_ts: Date | null
  still_lat: number | null
  still_lon: number | null
}

const toOpen = (r: Row): Open => ({
  status: r.status === 'candidate' ? 'candidate' : 'active',
  startedAt: r.started_at,
  start: { lat: r.start_lat, lon: r.start_lon },
  last: { ts: r.last_ts, lat: r.last_lat, lon: r.last_lon },
  distanceM: r.distance_m,
  maxSpeed: r.max_speed,
  still: r.still_ts ? { ts: r.still_ts, lat: r.still_lat!, lon: r.still_lon! } : null,
})

/** The place (if any) whose circle contains the point; the nearest centre wins. */
function placeAt(places: { name: string; lat: number; lon: number; radius_m: number }[], p: Point): string | null {
  let best: string | null = null
  let bestD = Infinity
  for (const pl of places) {
    const d = haversineM(p, pl)
    if (d <= pl.radius_m && d < bestD) ((best = pl.name), (bestD = d))
  }
  return best
}

const COLS = [
  'id',
  'user_id',
  'status',
  'started_at',
  'ended_at',
  'start_lat',
  'start_lon',
  'end_lat',
  'end_lon',
  'start_place',
  'end_place',
  'distance_m',
  'max_speed',
  'mode',
]
/** The columns publicTrip() reads, optionally table-qualified. */
export const tripCols = (alias = '') => COLS.map((c) => (alias ? `${alias}.${c}` : c)).join(', ')
const TRIP_COLS = tripCols()

/** The public shape of a trip (no path; see GET /v1/trips/:id). */
export const publicTrip = (r: Record<string, any>) => ({
  id: r.id,
  user_id: r.user_id,
  status: r.status,
  mode: r.mode,
  started_at: r.started_at,
  ended_at: r.ended_at,
  distance_m: r.distance_m,
  max_speed: r.max_speed,
  start_lat: r.start_lat,
  start_lon: r.start_lon,
  start_place: r.start_place,
  end_lat: r.end_lat,
  end_lon: r.end_lon,
  end_place: r.end_place,
})

/** Raw positions of a user between two times, as points for a trail. */
async function trail(c: PoolClient, userId: string, from: Date, to: Date): Promise<Point[]> {
  const { rows } = await c.query(
    `SELECT p.lat, p.lon FROM positions p JOIN devices d ON d.id = p.device_id
     WHERE d.user_id = $1 AND p.status = 'accepted' AND p.ts BETWEEN $2 AND $3 AND COALESCE(p.accuracy, 0) <= $4 ORDER BY p.ts`,
    [userId, from, to, MAX_ACCURACY_M],
  )
  return rows
}

/** Write the outcome of a batch: finalise ended trips, upsert the open one, drop dropped candidates. */
async function persist(
  ctx: Ctx,
  c: PoolClient,
  circleId: string,
  userId: string,
  existing: Row | null,
  res: BatchResult,
): Promise<{ changed: unknown[]; onTripChanged: boolean }> {
  const { rows: places } = await c.query('SELECT name, lat, lon, radius_m FROM places WHERE circle_id = $1', [circleId])
  const changed: unknown[] = []
  let usedExisting = false

  for (const { finished: f, fromExisting } of res.closed) {
    const reuse = fromExisting && existing && !usedExisting
    if (reuse) usedExisting = true
    if (!f) {
      if (reuse) await c.query('DELETE FROM trips WHERE id = $1', [existing!.id])
      continue
    }
    const path = simplify(await trail(c, userId, f.startedAt, f.endedAt), TRIP.PATH_TOLERANCE_M, TRIP.PATH_MAX_POINTS)
    const vals = [
      f.startedAt,
      f.endedAt,
      f.start.lat,
      f.start.lon,
      f.end.lat,
      f.end.lon,
      placeAt(places, f.start),
      placeAt(places, f.end),
      f.distanceM,
      f.maxSpeed,
      f.mode,
      f.endedAt,
      f.end.lat,
      f.end.lon,
      JSON.stringify(path),
    ]
    const { rows } = reuse
      ? await c.query(
          `UPDATE trips SET status='done', started_at=$2, ended_at=$3, start_lat=$4, start_lon=$5, end_lat=$6, end_lon=$7,
             start_place=$8, end_place=$9, distance_m=$10, max_speed=$11, mode=$12, last_ts=$13, last_lat=$14, last_lon=$15,
             still_ts=NULL, still_lat=NULL, still_lon=NULL, path=$16 WHERE id=$1 RETURNING ${TRIP_COLS}`,
          [existing!.id, ...vals],
        )
      : await c.query(
          `INSERT INTO trips (user_id, status, started_at, ended_at, start_lat, start_lon, end_lat, end_lon, start_place, end_place,
             distance_m, max_speed, mode, last_ts, last_lat, last_lon, path)
           VALUES ($1,'done',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING ${TRIP_COLS}`,
          [userId, ...vals],
        )
    changed.push(publicTrip(rows[0]))
  }

  const o = res.open
  const keep = existing && !usedExisting && res.existingAlive
  if (existing && !usedExisting && !keep) await c.query('DELETE FROM trips WHERE id = $1', [existing.id])
  let onTripChanged = res.closed.some((x) => x.finished)
  if (o) {
    const vals = [
      o.status,
      o.startedAt,
      o.start.lat,
      o.start.lon,
      o.distanceM,
      o.maxSpeed,
      o.last.ts,
      o.last.lat,
      o.last.lon,
      o.still?.ts ?? null,
      o.still?.lat ?? null,
      o.still?.lon ?? null,
    ]
    const startPlace = o.status === 'active' ? placeAt(places, o.start) : null
    const { rows } = keep
      ? await c.query(
          `UPDATE trips SET status=$2, started_at=$3, start_lat=$4, start_lon=$5, distance_m=$6, max_speed=$7, last_ts=$8,
             last_lat=$9, last_lon=$10, still_ts=$11, still_lat=$12, still_lon=$13, start_place=COALESCE(start_place, $14)
           WHERE id=$1 RETURNING ${TRIP_COLS}`,
          [existing!.id, ...vals, startPlace],
        )
      : await c.query(
          `INSERT INTO trips (user_id, status, started_at, start_lat, start_lon, distance_m, max_speed, last_ts, last_lat, last_lon,
             still_ts, still_lat, still_lon, start_place)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING ${TRIP_COLS}`,
          [userId, ...vals, startPlace],
        )
    // Only tell clients when an active trip begins; per-fix progress is the member's own position stream.
    if (o.status === 'active' && existing?.status !== 'active') {
      changed.push(publicTrip(rows[0]))
      onTripChanged = true
    }
  }
  return { changed, onTripChanged }
}

/** Open trip row for a user, locked for the rest of the transaction. */
async function lockOpen(c: PoolClient, userId: string): Promise<Row | null> {
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 7))', [`trip:${userId}`])
  const { rows } = await c.query("SELECT * FROM trips WHERE user_id = $1 AND status <> 'done'", [userId])
  return rows[0] ?? null
}

const announce = async (
  ctx: Ctx,
  circleId: string,
  userId: string,
  r: { changed: unknown[]; onTripChanged: boolean },
) => {
  for (const trip of r.changed) ctx.hub.broadcast(circleId, { type: 'trip.updated', trip })
  if (r.onTripChanged) await broadcastMember(ctx, circleId, userId)
}

/** Feed freshly ingested fixes (time-ordered) to the detector. `prev` is the user's previous fix, if known. */
export async function trackTrips(ctx: Ctx, circleId: string, userId: string, prev: Fix | null, fixes: Fix[]) {
  const out = await tx(ctx.db, async (c) => {
    const existing = await lockOpen(c, userId)
    const res = runBatch(existing ? toOpen(existing) : null, prev, fixes)
    return persist(ctx, c, circleId, userId, existing, res)
  })
  await announce(ctx, circleId, userId, out)
}

/** Close trips whose phone went quiet (it stops reporting when parked, or is switched off). */
export async function closeIdleTrips(ctx: Ctx) {
  const { rows } = await ctx.db.query(
    `SELECT t.user_id, m.circle_id FROM trips t JOIN memberships m ON m.user_id = t.user_id
     WHERE t.status <> 'done' AND t.last_ts < now() - make_interval(secs => $1)`,
    [TRIP.GAP_MS / 1000],
  )
  for (const { user_id, circle_id } of rows) {
    const out = await tx(ctx.db, async (c) => {
      const existing = await lockOpen(c, user_id)
      if (!existing || existing.last_ts.getTime() > Date.now() - TRIP.GAP_MS) return null
      const open = toOpen(existing)
      const finished = open.status === 'active' ? finish(open, open.still ?? open.last) : null
      return persist(ctx, c, circle_id, user_id, existing, {
        open: null,
        closed: [{ finished, fromExisting: true }],
        existingAlive: false,
      })
    })
    if (out) await announce(ctx, circle_id, user_id, out)
  }
}

/** Live path for a trip that is still open: its raw positions so far. */
export async function livePath(ctx: Ctx, userId: string, from: Date, to: Date) {
  const c = await ctx.db.connect()
  try {
    return simplify(await trail(c, userId, from, to), TRIP.PATH_TOLERANCE_M, TRIP.PATH_MAX_POINTS)
  } finally {
    c.release()
  }
}

export const deleteOldTrips = (ctx: Ctx) =>
  ctx.db.query(
    `DELETE FROM trips t USING memberships m, circles c
     WHERE t.status = 'done' AND m.user_id = t.user_id AND c.id = m.circle_id AND c.trip_retention_days IS NOT NULL
       AND t.ended_at < now() - make_interval(days => c.trip_retention_days)`,
  )
