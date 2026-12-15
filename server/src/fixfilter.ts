/**
 * Location fix outlier filter. Pure functions, no I/O; the design and test cases are in docs/FIX_FILTER.md.
 *
 * Each device has one trusted `anchor` (the last accepted fix). A new fix is plausible if it is no further from the
 * anchor than `maxSpeed * elapsed` (minus both accuracy radii). Implausible fixes are held in a small chain; once the
 * chain is long and old enough, the jump is considered real and the whole chain is accepted.
 */
import { haversineM } from './geofence.js'

export interface Fix {
  ts: number // ms epoch, device fix time
  lat: number
  lon: number
  acc: number // metres
}

export interface FilterState<F extends Fix = Fix> {
  anchor?: F
  pending: F[]
}

export type Verdict<F extends Fix = Fix> =
  | { kind: 'accept'; fixes: F[] } // 1+ fixes, in time order
  | { kind: 'hold' }
  | { kind: 'reject'; reason: 'invalid' | 'low_accuracy' | 'stale' }

export interface FilterParams {
  maxSpeed: number // m/s: faster than this over the elapsed time is implausible
  maxAccuracy: number // m: fixes vaguer than this are rejected and never anchor
  confirmFixes: number // a held chain this long...
  confirmMs: number // ...spanning this long is accepted as a real jump
  pendingTtlMs: number // a held chain older than this is dropped
  maxFutureMs: number // allowed clock skew
  pendingCap: number // bounds memory
}

export const DEFAULT_PARAMS: FilterParams = {
  maxSpeed: 100,
  maxAccuracy: 1000,
  confirmFixes: 3,
  confirmMs: 30_000,
  pendingTtlMs: 600_000,
  maxFutureMs: 60_000,
  pendingCap: 32,
}

function plausible(a: Fix, b: Fix, p: FilterParams, speed = p.maxSpeed): boolean {
  const dt = Math.max((b.ts - a.ts) / 1000, 1)
  const slack = Math.min(a.acc, p.maxAccuracy) + Math.min(b.acc, p.maxAccuracy)
  return haversineM(a, b) - slack <= speed * dt
}

/** Held fixes must agree with each other, but at a higher speed than a ground glitch allows, so airliners confirm. */
const CHAIN_SPEED_FACTOR = 3

/** Judge one fix against the device's state, updating the state. `nowMs` is the server clock. */
export function ingest<F extends Fix>(s: FilterState<F>, f: F, nowMs: number, p: FilterParams): Verdict<F> {
  if (
    ![f.ts, f.lat, f.lon, f.acc].every(Number.isFinite) ||
    Math.abs(f.lat) > 90 ||
    Math.abs(f.lon) > 180 ||
    f.acc <= 0 ||
    (f.lat === 0 && f.lon === 0) ||
    f.ts > nowMs + p.maxFutureMs
  )
    return { kind: 'reject', reason: 'invalid' }
  if (f.acc > p.maxAccuracy) return { kind: 'reject', reason: 'low_accuracy' }

  const a = s.anchor
  if (!a) {
    s.anchor = f
    return { kind: 'accept', fixes: [f] }
  }
  if (f.ts <= a.ts) return { kind: 'reject', reason: 'stale' }

  if (plausible(a, f, p)) {
    s.anchor = f
    s.pending = []
    return { kind: 'accept', fixes: [f] }
  }

  let chain = s.pending
  if (chain.length && f.ts - chain[0].ts > p.pendingTtlMs) chain = []
  const last = chain[chain.length - 1]
  if (last && f.ts <= last.ts) return { kind: 'reject', reason: 'stale' }
  chain = last && plausible(last, f, p, p.maxSpeed * CHAIN_SPEED_FACTOR) ? [...chain, f] : [f]
  if (chain.length > p.pendingCap) chain.shift()
  s.pending = chain

  if (chain.length >= p.confirmFixes && f.ts - chain[0].ts >= p.confirmMs) {
    s.anchor = f
    s.pending = []
    return { kind: 'accept', fixes: chain }
  }
  return { kind: 'hold' }
}
