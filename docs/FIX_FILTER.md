# Location fix filter: outlier rejection

Part of CirclePin · Status: implemented (server) · Code: `server/src/fixfilter.ts`, wired in `server/src/routes/positions.ts` · Companion to `SPEC.md`

> **As built.** The server runs this filter on every upload; the apps need no changes, because it only decides which
> stored fixes count. Differences from the draft below:
>
> - Held fixes only need to agree with each other at up to `3 × V_MAX` (300 m/s). With plain `V_MAX` an airliner's
>   fixes never chain, so the airliner row in section 6 would not hold.
> - A fix with no accuracy (or `0`) is judged as `50 m` instead of being rejected, because the `accuracy` field is optional.
> - Rejected `stale` rows are stored with `status = rejected`. That includes late offline-queue uploads older than the
>   newest accepted fix, so they do not appear in history.
> - Held fixes that are neither confirmed nor accepted are marked `rejected` / `outlier` when the chain is discarded,
>   or on server restart. Rejected rows are pruned after 3 days.
> - The response of `POST /v1/positions` reports `{accepted, held, rejected, paused}`.
> - The parameters are environment variables, see [Configuration](CONFIGURATION.md#location-fix-filter).

## 1. Problem

Phones occasionally report garbage fixes: stale cached positions, cell-tower or Wi-Fi mislocations, bad timestamps, or `(0,0)`. One bad fix can fire a false "left Home" alert or drag a member's pin across the planet.

We need a filter that is:

- **Time-aware:** what is plausible depends on how long since the last fix.
- **Persistence-aware:** a jump that keeps being reported is probably real (flight, tunnel exit, long gap).
- **Simple and cheap:** O(1) per fix, a few floats of state per device, no ML, no Kalman filter.

Example: Indiana → Antarctica in 5 seconds is rejected. The same jump reported consistently for 30+ seconds is accepted.

## 2. Idea in one paragraph

Keep one trusted **anchor** (last accepted fix) per device. A new fix is **plausible** if the distance to the anchor, minus both fixes' accuracy radii, is no more than `V_MAX × elapsed time`. Plausible fixes are accepted and become the new anchor. Implausible fixes are **held** in a small pending chain. If the chain grows to `K_MIN` fixes spanning at least `T_MIN` seconds, where each is plausible relative to the previous held fix, the jump is considered real: the chain is accepted and the anchor moves. If a later fix is plausible against the old anchor, the held chain was noise and is discarded.

## 3. Rules, in order

For each incoming fix `f` (device fix time `f.ts`, `lat`, `lon`, `acc` in meters):

1. **Validity.** Reject if any value is non-finite, `|lat| > 90`, `|lon| > 180`, `acc <= 0`, `(lat, lon) == (0, 0)`, or `f.ts > server_now + 60 s` (clock skew or garbage timestamp).
2. **Accuracy gate.** Reject if `f.acc > A_MAX` (1000 m). A 3 km cell-tower fix must never become the anchor, because its large radius would make almost any later fix look plausible.
3. **First fix.** If no anchor exists, accept and set the anchor.
4. **Ordering.** If `f.ts <= anchor.ts`, reject as stale or duplicate. It is stored for debugging but never updates live state.
5. **Plausibility vs anchor.** Let
   - `dt = max((f.ts − anchor.ts) / 1000, 1)` seconds
   - `d = haversine(anchor, f)` meters
   - `slack = min(anchor.acc, A_MAX) + min(f.acc, A_MAX)`
   - plausible if `d − slack <= V_MAX × dt`

   If plausible: accept, set `anchor = f`, clear the pending chain.
6. **Implausible: hold.**
   - Drop the pending chain if its first fix is older than `PENDING_TTL` (10 min).
   - If the chain is non-empty and `f` is plausible relative to the chain's last fix (same test as step 5), append `f`. If `f.ts <= last.ts`, reject as stale. Otherwise start a new chain `[f]`.
   - If the chain now has `>= K_MIN` fixes **and** spans `>= T_MIN` seconds, accept the whole chain in order, set `anchor = f`, and clear the chain.
   - Otherwise return **hold** (not shown, not used for geofences yet).

## 4. Parameters

| Name | Default | Why |
|---|---|---|
| `V_MAX` | 100 m/s (360 km/h) | Above cars and high-speed rail. Airliners (~250 m/s) are handled by persistence instead of a higher cap, so ground glitches are caught tightly. |
| `A_MAX` | 1000 m | Fixes worse than this are too vague to trust as an anchor. |
| `K_MIN` | 3 fixes | One or two bad fixes can be a burst. Three mutually consistent fixes are real. |
| `T_MIN` | 30 s | Prevents a rapid burst of identical bad fixes from passing on count alone. |
| `PENDING_TTL` | 10 min | Stale chains should not combine with new data. |
| `MAX_FUTURE` | 60 s | Allowed clock skew. |
| `PENDING_CAP` | 32 fixes | Bounds memory. Drop the oldest when exceeded. |

All are server config with these defaults.

## 5. Reference implementation (TypeScript)

```ts
interface Fix { ts: number; lat: number; lon: number; acc: number } // ts = ms epoch (device fix time)
interface State { anchor?: Fix; pending: Fix[] }
type Verdict =
  | { kind: 'accept'; fixes: Fix[] }   // 1+ fixes, in time order
  | { kind: 'hold' }
  | { kind: 'reject'; reason: string };

const P = { VMAX: 100, AMAX: 1000, MAX_FUTURE_MS: 60_000,
            K_MIN: 3, T_MIN_MS: 30_000, TTL_MS: 600_000, CAP: 32 };

const R = 6_371_008.8, RAD = Math.PI / 180;
function haversine(a: Fix, b: Fix): number {
  const dLat = (b.lat - a.lat) * RAD, dLon = (b.lon - a.lon) * RAD;
  const h = Math.sin(dLat / 2) ** 2 +
            Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function plausible(a: Fix, b: Fix): boolean {
  const dt = Math.max((b.ts - a.ts) / 1000, 1);
  const slack = Math.min(a.acc, P.AMAX) + Math.min(b.acc, P.AMAX);
  return haversine(a, b) - slack <= P.VMAX * dt;
}

function ingest(s: State, f: Fix, nowMs: number): Verdict {
  if (![f.ts, f.lat, f.lon, f.acc].every(Number.isFinite) ||
      Math.abs(f.lat) > 90 || Math.abs(f.lon) > 180 || f.acc <= 0 ||
      (f.lat === 0 && f.lon === 0) || f.ts > nowMs + P.MAX_FUTURE_MS)
    return { kind: 'reject', reason: 'invalid' };
  if (f.acc > P.AMAX) return { kind: 'reject', reason: 'low_accuracy' };

  const a = s.anchor;
  if (!a) { s.anchor = f; return { kind: 'accept', fixes: [f] }; }
  if (f.ts <= a.ts) return { kind: 'reject', reason: 'stale' };

  if (plausible(a, f)) {
    s.anchor = f; s.pending = [];
    return { kind: 'accept', fixes: [f] };
  }

  let p = s.pending;
  if (p.length && f.ts - p[0].ts > P.TTL_MS) p = [];
  const last = p[p.length - 1];
  if (last && f.ts <= last.ts) return { kind: 'reject', reason: 'stale' };
  p = last && plausible(last, f) ? [...p, f] : [f];
  if (p.length > P.CAP) p.shift();
  s.pending = p;

  if (p.length >= P.K_MIN && f.ts - p[0].ts >= P.T_MIN_MS) {
    s.anchor = f; s.pending = [];
    return { kind: 'accept', fixes: p };
  }
  return { kind: 'hold' };
}
```

## 6. Behavior on test cases

| Case | Result |
|---|---|
| Walking, 1.4 m/s, fixes every 10 s | Accepted every time |
| Indiana → Antarctica, 5 s apart | `d ≈ 14,500 km` vs allowed ≈ 500 m: **held** |
| Same jump, then 3 consistent fixes over 30+ s | Chain **accepted**, anchor moves |
| Single 3 km spike at 30 s, then back near the anchor | Spike held, next fix plausible vs anchor: accepted, chain discarded |
| Phone off 6 h, reappears 800 km away | `dt = 21,600 s`, allowed 2,160 km: accepted directly |
| Airliner at 250 m/s, fixes every 10 s | First fix held, chain accepted after 3 fixes / 30 s |
| Bad anchor accepted earlier (a plausible-but-wrong fix) | Real fixes held, chain accepted after persistence. Self-corrects |
| Cell fix with `acc = 1800` | Rejected (`low_accuracy`), never anchors |
| Duplicate or out-of-order timestamp | Rejected (`stale`) |
| `(0, 0)` | Rejected (`invalid`) |

## 7. Integration

- **Where:** server-side in the ingest path, before the geofence engine. Clients may run the same logic as a pre-filter to save bandwidth, but the server is authoritative.
- **State:** `State` per device. The anchor is rebuilt from the latest accepted row on cold start. The pending chain lives in memory only. Losing it on restart is harmless.
- **Storage:** add `status` to `positions`: `accepted | held | rejected`, plus `reject_reason`. Promote `held` rows to `accepted` when a chain is accepted. Prune `rejected` rows after a few days. Only `accepted` rows feed the live map, history, trips, and geofence/arrive-leave events.
- **Geofence interplay:** the geofence hysteresis (e.g. two consecutive fixes) runs after this filter, so the two layers compound. Held fixes never trigger events. This adds up to `T_MIN` of latency to a real long jump, which is acceptable.
- **Concurrency:** process each device's fixes sequentially (per-device queue or row lock) so batched uploads from the offline queue are ingested in timestamp order. Sort a batch by `ts` before ingesting.
- **Cost:** one haversine and a few comparisons per fix, usually one. Memory is under ~1 KB per device.

## 8. Known limits and optional upgrades

- A 2 km glitch while someone is walking is physically "possible" under `V_MAX = 100 m/s` with long enough `dt`, so it can pass. Upgrade: tighten the cap based on recent speed, e.g. `v_allowed = max(15 m/s, 4 × recent_speed)`, with the persistence path still handling real fast changes.
- Use the platform-reported fix speed and course to sanity check direction. Not needed for v1.
- Per-device tuning (e.g. a "vehicle" tag) is unnecessary because persistence covers fast legitimate movement.
- If real-world logs show too many held legitimate fixes, loosen `K_MIN` or `T_MIN` first before touching `V_MAX`.

## 9. Test plan

Unit tests are table-driven using the cases in section 6, plus property tests:

- Any sequence of plausible fixes is always accepted.
- Shuffling a batch then sorting by `ts` gives the same result as in-order ingest.
- A constant far-away stream is always accepted within `K_MIN` fixes and `T_MIN`.
- Interleaved good and far fixes never moves the anchor to the far location.
