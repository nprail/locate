import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { runRetention } from '../src/jobs.js'
import { closeIdleTrips, finish, modeOf, runBatch, simplify, TRIP, type Fix, type Open } from '../src/trips.js'
import { testApp } from './helpers.js'

// --- pure detector ------------------------------------------------------------------------------

const T0 = Date.UTC(2026, 0, 1, 8, 0, 0)
const M_PER_DEG = 111195
/** Fixes heading north from `lat0`, one every `everyS` seconds at `speed` m/s, starting `atS` seconds after T0. */
function leg(lat0: number, atS: number, n: number, everyS: number, speed: number, extra: Partial<Fix> = {}): Fix[] {
  return Array.from({ length: n }, (_, i) => ({
    ts: new Date(T0 + (atS + i * everyS) * 1000),
    lat: lat0 + (speed * i * everyS) / M_PER_DEG,
    lon: -75,
    accuracy: 10,
    speed,
    ...extra,
  }))
}
const last = (f: Fix[]) => f[f.length - 1]
const sec = (f: Fix, s: number) => ({ ...f, ts: new Date(f.ts.getTime() + s * 1000), speed: 0 })

test('a drive followed by a long stop is one trip', () => {
  const drive = leg(40, 0, 60, 10, 10) // 10 m/s for 10 min: ~6 km
  const stop = Array.from({ length: 8 }, (_, i) => sec(last(drive), 60 * (i + 1)))
  const r = runBatch(null, null, [...drive, ...stop])
  assert.equal(r.open, null)
  assert.equal(r.closed.length, 1)
  const f = r.closed[0].finished!
  assert.equal(f.mode, 'drive')
  assert.ok(Math.abs(f.distanceM - 5900) < 300, `distance ${f.distanceM}`)
  // The trip ends where the stop began, not minutes later.
  assert.equal(f.endedAt.getTime(), stop[0].ts.getTime())
})

test('a red light does not end a trip, a long stop does', () => {
  const a = leg(40, 0, 30, 10, 10)
  const light = Array.from({ length: 9 }, (_, i) => sec(last(a), 10 * (i + 1))) // 90 s
  const b = leg(last(a).lat, 400, 30, 10, 10)
  const mid = runBatch(null, null, [...a, ...light, ...b])
  assert.equal(mid.closed.length, 0)
  assert.equal(mid.open?.status, 'active')
  assert.equal(mid.open?.still, null)
})

test('short hops and GPS jitter are not trips', () => {
  const hop = [
    ...leg(40, 0, 3, 5, 3),
    ...Array.from({ length: 70 }, (_, i) => sec(leg(40, 0, 3, 5, 3)[2], 10 * (i + 1))),
  ]
  const r = runBatch(null, null, hop)
  assert.equal(r.closed.length, 1)
  assert.equal(r.closed[0].finished, null) // ~30 m: dropped
  const jitter = leg(40, 0, 100, 10, 0.4) // below the moving threshold
  const j = runBatch(null, null, jitter)
  assert.equal(j.open, null)
  assert.equal(j.closed.length, 0)
})

test('one moving fix alone is only a candidate and is dropped by a slow one', () => {
  const r = runBatch(null, sec(leg(40, 0, 1, 1, 0)[0], -5), [...leg(40, 0, 1, 1, 12), sec(leg(40, 0, 1, 1, 12)[0], 5)])
  assert.equal(r.open, null)
  assert.equal(r.closed.length, 0)
})

test('silence longer than the gap ends the trip where it was last seen', () => {
  const a = leg(40, 0, 40, 10, 10)
  const b = leg(41, 3600, 40, 10, 10)
  const r = runBatch(null, null, [...a, ...b])
  assert.equal(r.closed.length, 1)
  assert.equal(r.closed[0].finished!.endedAt.getTime(), last(a).ts.getTime())
  assert.equal(r.open?.status, 'active')
  assert.equal(r.open!.startedAt.getTime(), b[0].ts.getTime())
})

test('batching does not change the result (uploads arrive in chunks)', () => {
  const fixes = [
    ...leg(40, 0, 60, 10, 10),
    ...Array.from({ length: 8 }, (_, i) => sec(leg(40, 0, 60, 10, 10)[59], 60 * (i + 1))),
  ]
  const whole = runBatch(null, null, fixes)
  let open: Open | null = null
  let prev: Fix | null = null
  const closed: unknown[] = []
  for (let i = 0; i < fixes.length; i += 7) {
    const chunk = fixes.slice(i, i + 7)
    const r = runBatch(open, prev, chunk)
    open = r.open
    closed.push(...r.closed.map((c) => c.finished))
    prev = last(chunk)
  }
  assert.deepEqual(
    closed,
    whole.closed.map((c) => c.finished),
  )
})

test('speed is derived from positions when the phone sends none; poor fixes are ignored', () => {
  const noSpeed = leg(40, 0, 40, 10, 10).map((f) => ({ ...f, speed: null }))
  assert.equal(runBatch(null, null, noSpeed).open?.status, 'active')
  const bad = leg(40, 0, 40, 10, 10, { accuracy: 500 })
  assert.equal(runBatch(null, null, bad).open, null)
})

test('mode from average and peak speed; finish() enforces minimums', () => {
  assert.equal(modeOf(1000, 700_000, 2), 'walk')
  assert.equal(modeOf(4000, 700_000, 8), 'bike')
  assert.equal(modeOf(10000, 700_000, 25), 'drive')
  const o: Open = {
    status: 'active',
    startedAt: new Date(T0),
    start: { lat: 0, lon: 0 },
    last: leg(0, 0, 1, 1, 0)[0],
    distanceM: TRIP.MIN_DISTANCE_M - 1,
    maxSpeed: 5,
    still: null,
  }
  assert.equal(finish(o, leg(0, 600, 1, 1, 0)[0]), null)
})

test('simplify keeps corners, drops collinear points, and respects the cap', () => {
  const line = Array.from({ length: 100 }, (_, i) => ({ lat: 40 + i * 1e-4, lon: -75 }))
  assert.equal(simplify(line, 12, 400).length, 2)
  const ell = [...line, ...Array.from({ length: 100 }, (_, i) => ({ lat: 40.0099, lon: -75 + (i + 1) * 1e-4 }))]
  assert.equal(simplify(ell, 12, 400).length, 3)
  const wiggle = Array.from({ length: 2000 }, (_, i) => ({ lat: 40 + i * 1e-4, lon: -75 + (i % 2) * 3e-4 }))
  assert.ok(simplify(wiggle, 12, 50).length <= 50)
})

// --- through the API -----------------------------------------------------------------------------

let t: Awaited<ReturnType<typeof testApp>>
let ada: { token: string; id: string }
before(async () => {
  t = await testApp()
  ada = await t.setup()
})
after(async () => {
  await t.app.close()
})

/** Fixes in the recent past, as the API wants them. `base` is minutes ago for the first fix. */
const ago = (base: number, fixes: Fix[]) =>
  fixes.map((f) => ({ ...f, ts: new Date(Date.now() - base * 60_000 + (f.ts.getTime() - T0)).toISOString() }))
const trips = async (q = '') => (await t.call('GET', `/v1/trips${q}`, ada.token)).body as any[]
const me = async () => (await t.call('GET', '/v1/members', ada.token)).body.find((m: any) => m.id === ada.id)

test('trips are detected from uploads, with places, path and live status', async () => {
  const home = await t.call('POST', '/v1/places', ada.token, { name: 'Home', lat: 40, lon: -75, radius_m: 150 })
  assert.equal(home.status, 201)
  const school = await t.call('POST', '/v1/places', ada.token, { name: 'School', lat: 40.054, lon: -75, radius_m: 150 })
  assert.equal(school.status, 201)

  const parked = leg(40, 0, 2, 10, 0)
  const drive = leg(40.0001, 30, 60, 10, 10) // ~6 km north, ends near School
  // First batch: still parked, then the drive underway. The trip is live.
  await t.post(ada.token, ago(120, [...parked, ...drive.slice(0, 30)]))
  assert.ok((await me()).trip_since, 'on a trip')
  const live = await trips()
  assert.equal(live.length, 1)
  assert.equal(live[0].status, 'active')
  assert.equal(live[0].start_place, 'Home')
  assert.equal((await t.call('GET', `/v1/trips/${live[0].id}`, ada.token)).body.path.length >= 2, true)

  // Second batch finishes the drive and parks for a while.
  const stop = Array.from({ length: 8 }, (_, i) => sec(last(drive), 60 * (i + 1)))
  await t.post(ada.token, ago(120, [...drive.slice(30), ...stop]))
  assert.equal((await me()).trip_since, null)
  const done = await trips()
  assert.equal(done.length, 1)
  assert.equal(done[0].id, live[0].id, 'the live trip became the finished one')
  assert.equal(done[0].status, 'done')
  assert.equal(done[0].mode, 'drive')
  assert.equal(done[0].end_place, 'School')
  assert.ok(Math.abs(done[0].distance_m - 5900) < 300)
  const detail = (await t.call('GET', `/v1/trips/${done[0].id}`, ada.token)).body
  assert.deepEqual(detail.path[0].length, 2)
  assert.ok(detail.path.length >= 2 && detail.path.length < 20, 'a straight drive simplifies to a few points')

  assert.equal((await trips(`?user_id=${ada.id}`)).length, 1)
  assert.equal((await t.call('GET', '/v1/trips/00000000-0000-4000-8000-000000000000', ada.token)).status, 404)
  assert.equal((await t.call('GET', '/v1/trips')).status, 401)
})

test('a trip whose phone goes quiet is closed by the idle job', async () => {
  const bob = await t.addUser(ada.token, 'bob')
  await t.post(bob.token, ago(7, leg(41, 0, 40, 10, 10))) // the drive ends about a minute ago
  assert.equal((await trips(`?user_id=${bob.id}`))[0].status, 'active')
  await closeIdleTrips(t.app.ctx) // not quiet long enough yet
  assert.equal((await trips(`?user_id=${bob.id}`))[0].status, 'active')
  await t.app.ctx.db.query(
    "UPDATE trips SET started_at = started_at - interval '20 minutes', last_ts = last_ts - interval '20 minutes' WHERE user_id = $1",
    [bob.id],
  )
  await closeIdleTrips(t.app.ctx)
  const [trip] = await trips(`?user_id=${bob.id}`)
  assert.equal(trip.status, 'done')
  assert.ok(trip.distance_m > 3000)
})

test('trips are kept forever unless the household sets a limit', async () => {
  const { call, app } = t
  assert.equal((await call('GET', '/v1/settings', ada.token)).body.trip_retention_days, null)
  const count = async () => (await app.ctx.db.query('SELECT count(*)::int n FROM trips')).rows[0].n
  const n = await count()
  await app.ctx.db.query("UPDATE trips SET ended_at = now() - interval '400 days' WHERE status = 'done'")
  await runRetention(app.ctx)
  assert.equal(await count(), n, 'no limit: nothing deleted')

  const set = await call('PATCH', '/v1/settings', ada.token, { trip_retention_days: 30 })
  assert.equal(set.body.trip_retention_days, 30)
  assert.equal(
    (await call('PATCH', '/v1/settings', ada.token, { stale_minutes: 60 })).body.trip_retention_days,
    30,
    'untouched by other edits',
  )
  assert.equal((await call('PATCH', '/v1/settings', ada.token, { trip_retention_days: 0 })).status, 400)
  await runRetention(app.ctx)
  assert.equal(await count(), 0, 'old trips deleted once a limit is set')

  assert.equal(
    (await call('PATCH', '/v1/settings', ada.token, { trip_retention_days: null })).body.trip_retention_days,
    null,
  )
})
