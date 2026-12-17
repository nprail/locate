/**
 * Smooth member markers between location fixes.
 *
 * Fixes arrive every 10-30 s while someone is moving, so a marker that jumps to each one leaps along the road.
 * From the phone's reported heading and speed (or, failing that, the last two fixes) we infer a velocity and
 * project the person ahead along it until the next fix is due, then glide the marker toward that projection
 * instead of snapping. Slowing between fixes is projected as braking to a stop, a turn cuts the projection short,
 * and the end of every projection eases to a halt. A fix that disagrees with the projection (a stop nobody saw
 * coming) pulls the marker over in about two seconds rather than teleporting it.
 *
 * Display only: nothing here is uploaded or stored, and the server's last known position is never altered.
 * iOS (`Motion.swift`) and Android (`Motion.kt`) implement the same algorithm with the same constants.
 */

export interface MotionFix {
  lat: number
  lon: number
  at: number // ms since epoch
  accuracy?: number | null
  speed?: number | null // m/s
  heading?: number | null // degrees clockwise from north, as the phone reported it
}

export interface LatLon {
  lat: number
  lon: number
}

export const MOTION = {
  MIN_SPEED: 1, // m/s: slower than a stroll is standing still
  MIN_STEP_M: 15, // fixes closer than this (or than their accuracy) say nothing about direction
  DEFAULT_GAP_S: 20, // assumed time between fixes when there is no earlier one to measure
  MAX_GAP_S: 180, // fixes further apart than this can't give a velocity (same cutoff as trips)
  MIN_AHEAD_S: 8, // always project at least this far...
  MAX_AHEAD_S: 30, // ...and never further than this
  AHEAD_FACTOR: 1.25, // project up to 1.25x the gap between the last two fixes: the next one is due by then
  EASE_S: 3, // the last stretch of the projection slows to a stop instead of halting dead
  MAX_DECEL: 6, // m/s2: braking harder than this is never extrapolated
  MIN_SPEED_DROP: 1, // m/s: slower than the last fix by this much counts as braking
  TURN_DEG: 30, // heading changing by more than this between fixes means a turn
  TURN_AHEAD_S: 2, // ...and nothing is projected through it
  TAU_S: 0.8, // the marker closes ~63% of its distance to the projection each TAU
  SNAP_M: 2000, // further away than this, jump rather than glide
  MAX_FRAME_S: 2, // no frames for this long (tab hidden): jump rather than glide
  SETTLED_M: 0.25, // closer than this to the projection counts as arrived
}

const M_PER_DEG = 111_320
const rad = (d: number) => (d * Math.PI) / 180
const cosLat = (lat: number) => Math.max(Math.cos(rad(lat)), 0.01)

/** Metres east and north from `a` to `b`. Flat-earth is plenty at the scale of a few fixes. */
function metres(a: LatLon, b: LatLon) {
  return { e: (b.lon - a.lon) * M_PER_DEG * cosLat(a.lat), n: (b.lat - a.lat) * M_PER_DEG }
}

function offset(p: LatLon, e: number, n: number): LatLon {
  return { lat: p.lat + n / M_PER_DEG, lon: p.lon + e / (M_PER_DEG * cosLat(p.lat)) }
}

export interface Velocity {
  e: number // m/s east
  n: number // m/s north
  speed: number // m/s
  heading: number // degrees clockwise from north
  decel: number // m/s2 the person is slowing by (0 = steady speed)
  maxAheadS: number
}

/** Smallest angle between two compass headings, 0-180. */
const angleBetween = (a: number, b: number) => Math.abs(((((a - b) % 360) + 540) % 360) - 180)

/**
 * Velocity at `cur`, or null when it doesn't show the person moving along a line. Direction is the phone's own
 * course when it reported one (so even a first fix can be projected), else the bearing from `prev`. Speed is the
 * reported one, else distance over time from `prev`. Slowing between two reported speeds becomes a deceleration,
 * and a heading that is changing between fixes (a turn) shortens the projection to almost nothing.
 */
export function velocityOf(prev: MotionFix | null, cur: MotionFix): Velocity | null {
  const dt = prev ? (cur.at - prev.at) / 1000 : 0
  const gapOk = dt > 0 && dt <= MOTION.MAX_GAP_S
  let e = 0
  let n = 0
  let d = 0
  if (prev && gapOk) {
    ;({ e, n } = metres(prev, cur))
    d = Math.hypot(e, n)
    if (d < Math.max(MOTION.MIN_STEP_M, cur.accuracy ?? 0)) d = 0 // too short to say anything about direction
  }
  const speed = cur.speed != null && cur.speed >= 0 ? cur.speed : d > 0 ? d / dt : 0
  if (speed < MOTION.MIN_SPEED) return null
  const valid = (h?: number | null): h is number => h != null && h >= 0 && h < 360
  const bearing = d > 0 ? ((((Math.atan2(e, n) * 180) / Math.PI) % 360) + 360) % 360 : null
  const heading = valid(cur.heading) ? cur.heading : bearing
  if (heading == null) return null
  // A turn: the phone's heading now is not where the last two fixes were heading, or it moved on from the last fix's.
  const turning =
    (valid(cur.heading) && bearing != null && angleBetween(cur.heading, bearing) > MOTION.TURN_DEG) ||
    (gapOk && valid(prev?.heading) && valid(cur.heading) && angleBetween(prev.heading, cur.heading) > MOTION.TURN_DEG)
  const slowing =
    gapOk &&
    prev?.speed != null &&
    cur.speed != null &&
    prev.speed >= 0 &&
    prev.speed - cur.speed >= MOTION.MIN_SPEED_DROP
  const decel = slowing ? Math.min(MOTION.MAX_DECEL, (prev!.speed! - cur.speed!) / dt) : 0
  const gap = gapOk ? dt : MOTION.DEFAULT_GAP_S
  return {
    e: Math.sin(rad(heading)) * speed,
    n: Math.cos(rad(heading)) * speed,
    speed,
    heading,
    decel,
    maxAheadS: turning
      ? MOTION.TURN_AHEAD_S
      : Math.min(MOTION.MAX_AHEAD_S, Math.max(MOTION.MIN_AHEAD_S, gap * MOTION.AHEAD_FACTOR)),
  }
}

/**
 * Metres travelled `ageS` seconds after the fix (capped at the projection's length). Braking carries on at a
 * constant deceleration and stops at zero speed; otherwise steady speed, easing to a stop over the last EASE_S so
 * the marker slows into its hold rather than halting dead.
 */
export function travelled(v: Velocity, ageS: number): number {
  const t = Math.min(Math.max(ageS, 0), v.maxAheadS)
  if (v.decel > 0) {
    const ts = Math.min(v.speed / v.decel, t)
    return v.speed * ts - (v.decel * ts * ts) / 2
  }
  const ease = Math.min(MOTION.EASE_S, v.maxAheadS / 3)
  const steady = v.maxAheadS - ease
  if (t <= steady) return v.speed * t
  const u = t - steady
  return v.speed * (steady + u - (u * u) / (2 * ease))
}

/** Where `cur` has probably got to `ageS` seconds later, or `cur` itself if there is no velocity. */
export function project(cur: LatLon, v: Velocity | null, ageS: number): LatLon {
  if (!v) return { lat: cur.lat, lon: cur.lon }
  const f = travelled(v, ageS) / v.speed
  return offset(cur, v.e * f, v.n * f)
}

interface State {
  prev: MotionFix | null
  cur: MotionFix
  v: Velocity | null
  frozen: boolean
  disp: LatLon
  tick: number | null // when `disp` was last advanced
}

/** Tracks the displayed position of each member. Feed it fixes with `update`, read positions with `position`. */
export class MotionTracker {
  private states = new Map<string, State>()

  /** Record a member's latest fix. `frozen` (paused sharing) shows the last known spot with no projection. */
  update(id: string, fix: MotionFix, frozen: boolean, now: number) {
    const s = this.states.get(id)
    if (!s) {
      this.states.set(id, {
        prev: null,
        cur: fix,
        v: velocityOf(null, fix),
        frozen,
        disp: { lat: fix.lat, lon: fix.lon },
        tick: null,
      })
      return
    }
    s.frozen = frozen
    if (fix.at > s.cur.at) {
      s.prev = s.cur
      s.cur = fix
      s.v = velocityOf(s.prev, fix)
      s.tick = now // the loop may have been idle; glide from here, don't treat the pause as a lost frame
    }
  }

  /** Forget members that are gone. */
  keepOnly(ids: Set<string>) {
    for (const id of this.states.keys()) if (!ids.has(id)) this.states.delete(id)
  }

  /** Where to draw the member now, and whether it is still moving (so the caller should keep animating). */
  position(id: string, now: number): { pos: LatLon; active: boolean } | null {
    const s = this.states.get(id)
    if (!s) return null
    const v = s.frozen ? null : s.v
    const target = project(s.cur, v, (now - s.cur.at) / 1000)
    const dt = s.tick == null ? Infinity : (now - s.tick) / 1000
    s.tick = now
    const { e, n } = metres(s.disp, target)
    const d = Math.hypot(e, n)
    if (dt > MOTION.MAX_FRAME_S || d > MOTION.SNAP_M) {
      s.disp = target
    } else if (d > 0) {
      const k = 1 - Math.exp(-dt / MOTION.TAU_S)
      s.disp = offset(s.disp, e * k, n * k)
    }
    const arrived = metres(s.disp, target)
    const moving = v != null && (now - s.cur.at) / 1000 < v.maxAheadS
    return { pos: s.disp, active: moving || Math.hypot(arrived.e, arrived.n) > MOTION.SETTLED_M }
  }
}
