import { DEFAULT_PARAMS } from '../src/fixfilter.js'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, test } from 'node:test'
import { hashPassword, passwordNeedsRehash, verifyPassword } from '../src/auth.js'
import { runRetention, runStaleCheck } from '../src/jobs.js'
import { testApp } from './helpers.js'

let t: Awaited<ReturnType<typeof testApp>>
let admin: { token: string; id: string } // Ada, the admin, signed in on an iPhone
before(async () => {
  t = await testApp()
  admin = await t.setup()
  await t.call('PATCH', '/v1/devices/me', admin.token, { push_provider: 'apns', push_target: 'admin-token' })
})
after(async () => {
  await t.app.close()
})

const HOME = { name: 'Home', lat: 40, lon: -75, radius_m: 100 }
const members = async () => (await t.call('GET', '/v1/members', admin.token)).body as any[]
const member = async (name: string) => (await members()).find((m) => m.name === name)
const lastEvent = async () => (await t.call('GET', '/v1/events?limit=1', admin.token)).body[0]
const withPush = (token: string, target: string) =>
  t.call('PATCH', '/v1/devices/me', token, { push_provider: 'fcm', push_target: target })

test('setup, login, invites, permissions', async () => {
  const { call } = t
  const again = await call('POST', '/v1/setup', undefined, {
    household_name: 'X',
    name: 'Eve',
    username: 'eve',
    password: 'password1',
    device: { platform: 'web' },
  })
  assert.equal(again.status, 409)
  assert.equal((await call('GET', '/v1/config')).body.needs_setup, false)

  const login = (password: string) =>
    call('POST', '/v1/auth/login', undefined, {
      username: 'ADA',
      password,
      device: { name: 'Laptop', platform: 'web' },
    })
  assert.equal(
    (
      await call('POST', '/v1/auth/login', undefined, {
        username: 'nobody',
        password: 'whatever1',
        device: { name: 'x', platform: 'web' },
      })
    ).status,
    401,
    'unknown user is a 401, not a crash',
  )
  assert.equal((await login('nope-nope')).status, 401)
  assert.equal((await login('password1')).status, 200)
  assert.equal((await call('GET', '/v1/members')).status, 401)
  assert.equal((await call('GET', '/v1/members', 'hl_bogus')).status, 401)

  const inv = await call('POST', '/v1/invites', admin.token, { role: 'child' })
  assert.match(inv.body.url, /\/join\/inv_/)
  assert.deepEqual((await call('GET', `/v1/invites/${inv.body.token}`)).body, { role: 'child', household_name: 'Home' })
  const body = { name: 'Kid', username: 'kid', password: 'password1', device: { name: 'P', platform: 'ios' } }
  const joined = await call('POST', `/v1/invites/${inv.body.token}/accept`, undefined, body)
  assert.equal(joined.status, 201)
  assert.equal(joined.body.user.role, 'child')
  // single use
  assert.equal(
    (await call('POST', `/v1/invites/${inv.body.token}/accept`, undefined, { ...body, username: 'kid2' })).status,
    404,
  )

  // non-admins can't invite, manage places, or change settings
  assert.equal((await call('POST', '/v1/invites', joined.body.token, {})).status, 403)
  assert.equal((await call('POST', '/v1/places', joined.body.token, HOME)).status, 403)
  assert.equal((await call('PATCH', '/v1/settings', joined.body.token, { retention_days: 5 })).status, 403)

  // duplicate username
  const inv2 = await call('POST', '/v1/invites', admin.token, {})
  assert.equal((await call('POST', `/v1/invites/${inv2.body.token}/accept`, undefined, body)).status, 409)

  // logout revokes the token
  await call('POST', '/v1/auth/logout', joined.body.token)
  assert.equal((await call('GET', '/v1/me', joined.body.token)).status, 401)
})

test('geofence: arrive/leave with hysteresis, opaque push to others only', async () => {
  const { call, post, fix, pushed } = t
  const bob = await t.addUser(admin.token, 'bob')
  const cat = await t.addUser(admin.token, 'cat')
  await withPush(bob.token, 'bob-token')
  await withPush(cat.token, 'cat-token')
  const place = (await call('POST', '/v1/places', admin.token, HOME)).body
  assert.equal((await call('GET', '/v1/places', bob.token)).body.length, 1)
  pushed.length = 0

  assert.equal((await post(bob.token, [fix(40.0001, -75)])).body.accepted, 1)
  let e = await lastEvent()
  assert.equal(e.type, 'arrive')
  assert.equal(e.place_name, 'Home')
  assert.deepEqual(pushed.map((p) => p.target).sort(), ['admin-token', 'cat-token']) // not bob
  assert.deepEqual(Object.keys(pushed[0]).sort(), ['event_id', 'provider', 'target']) // no names/places
  const b = await member('bob')
  assert.deepEqual(b.place_ids, [place.id])
  assert.equal(b.location.lat, 40.0001)

  // ~111 m: outside the radius but inside the hysteresis band, so still home
  pushed.length = 0
  await post(bob.token, [fix(40.001, -75)])
  assert.equal(pushed.length, 0)
  // far away: leaves
  await post(bob.token, [fix(41, -75)])
  e = await lastEvent()
  assert.equal(e.type, 'leave')
  assert.equal(pushed.length, 2)
  assert.equal((await call('GET', `/v1/events/${e.id}`, bob.token)).body.type, 'leave')

  // history is ordered; a retried batch doesn't duplicate
  const range = `/v1/members/${b.id}/history?from=2020-01-01&to=2030-01-01`
  const h1 = (await call('GET', range, cat.token)).body
  assert.equal(h1.length, 3)
  assert.ok(h1[0].ts < h1[1].ts)
  const retry = fix(41.5, -75)
  await post(bob.token, [retry])
  await post(bob.token, [retry])
  assert.equal((await call('GET', range, cat.token)).body.length, 4)
})

test('heading is stored, relayed on the member, and validated', async () => {
  const { post, fix } = t
  const ida = await t.addUser(admin.token, 'ida')
  assert.equal((await post(ida.token, [fix(10, 10, { heading: 270.5 })])).body.accepted, 1)
  assert.equal((await member('ida')).location.heading, 270.5)
  // a later fix without a course clears it rather than keeping a stale direction
  await post(ida.token, [fix(10.0001, 10)])
  assert.equal((await member('ida')).location.heading, null)
  for (const heading of [-1, 360]) assert.equal((await post(ida.token, [fix(10, 11, { heading })])).status, 400)
})

test("web devices can't upload; offline batches are processed oldest-first", async () => {
  const { call, post, fix } = t
  const web = (
    await call('POST', '/v1/auth/login', undefined, {
      username: 'ada',
      password: 'password1',
      device: { name: 'w', platform: 'web' },
    })
  ).body.token
  assert.equal((await post(web, [fix(1, 1)])).status, 403)

  const dan = await t.addUser(admin.token, 'dan')
  const [a, b, c] = [fix(10, 10), fix(10.5, 10), fix(11, 10)]
  await post(dan.token, [c, a, b]) // out of order on purpose
  assert.equal((await member('dan')).location.lat, 11)
})

test('outlier fixes are held, then confirmed by persistence, or discarded', async () => {
  const { call, post, fix, skip, app } = t
  app.ctx.config.fixFilter = { ...DEFAULT_PARAMS }
  const eli = await t.addUser(admin.token, 'eli')
  const id = (await member('eli')).id
  const history = async () =>
    (await call('GET', `/v1/members/${id}/history?from=2020-01-01&to=2030-01-01`, admin.token)).body.map(
      (p: any) => p.lat,
    )
  const status = async () =>
    (
      await app.ctx.db.query(
        'SELECT lat, status, reject_reason FROM positions p JOIN devices d ON d.id = p.device_id WHERE d.user_id = $1 ORDER BY ts',
        [id],
      )
    ).rows

  await post(eli.token, [fix(20, 20)])
  // a teleport one second later is held: not on the map, not in history
  let r = await post(eli.token, [fix(-60, 100)])
  assert.deepEqual([r.body.accepted, r.body.held, r.body.rejected], [0, 1, 0])
  assert.equal((await member('eli')).location.lat, 20)
  assert.deepEqual(await history(), [20])
  // vague fixes and (0, 0) are rejected with a reason
  await post(eli.token, [fix(20.0001, 20, { accuracy: 5000 }), fix(0, 0)])
  assert.deepEqual(
    (await status()).filter((x: any) => x.status === 'rejected').map((x: any) => x.reject_reason),
    ['low_accuracy', 'invalid'],
  )
  // the same far-away place reported for 30+ s is real: the whole chain is promoted
  skip(30_000)
  r = await post(eli.token, [fix(-60, 100), fix(-60, 100)])
  assert.equal(r.body.accepted, 3)
  assert.equal((await member('eli')).location.lat, -60)
  assert.deepEqual(await history(), [20, -60, -60, -60])

  // a lone spike is held and later discarded as an outlier
  skip(60_000)
  await post(eli.token, [fix(-50, 100)])
  r = await post(eli.token, [fix(-60.0001, 100)])
  assert.equal(r.body.accepted, 1)
  assert.deepEqual(
    (await status()).filter((x: any) => x.reject_reason === 'outlier').map((x: any) => x.lat),
    [-50],
  )
  assert.equal((await member('eli')).location.lat, -60.0001)
  app.ctx.config.fixFilter = { ...DEFAULT_PARAMS, maxSpeed: 1e9 }
})

test('after a restart the anchor is rebuilt and unconfirmed held fixes are dropped', async () => {
  const { post, fix, skip, app } = t
  app.ctx.config.fixFilter = { ...DEFAULT_PARAMS }
  const fay = await t.addUser(admin.token, 'fay')
  await post(fay.token, [fix(30, 30)])
  await post(fay.token, [fix(-30, -30)]) // held
  // a new server process has no in-memory state; make one by buildApp-ing is heavy, so clear the cache indirectly
  await app.ctx.db.query("UPDATE positions SET status = 'held' WHERE lat = -30")
  const { buildApp } = await import('../src/app.js')
  const again = await buildApp(app.ctx.config, { jobs: false })
  again.ctx.push = app.ctx.push
  skip(30_000)
  const res = await again.inject({
    method: 'POST',
    url: '/v1/positions',
    headers: { authorization: `Bearer ${fay.token}` },
    payload: { positions: [fix(30.0005, 30)] },
  })
  assert.equal(res.json().accepted, 1)
  assert.equal(
    (await app.ctx.db.query("SELECT count(*)::int n FROM positions WHERE lat = -30 AND reject_reason = 'outlier'"))
      .rows[0].n,
    1,
  )
  await again.close()
  app.ctx.config.fixFilter = { ...DEFAULT_PARAMS, maxSpeed: 1e9 }
})

test('drive time: an estimate by default, the router when ROUTING_URL is set', async () => {
  const { call, post, fix, app } = t
  const gus = await t.addUser(admin.token, 'gus')
  const hal = await t.addUser(admin.token, 'hal')
  const gusId = (await member('gus')).id
  const halId = (await member('hal')).id
  assert.equal((await call('GET', `/v1/members/${halId}/eta?from=${gusId}`, admin.token)).status, 404) // no fixes yet
  await post(gus.token, [fix(45, 10)])
  await post(hal.token, [fix(45.09, 10)]) // ~10 km north
  const eta = (await call('GET', `/v1/members/${halId}/eta?from=${gusId}`, admin.token)).body
  assert.deepEqual([eta.method, eta.from, eta.to], ['estimate', gusId, halId])
  assert.ok(eta.minutes >= 8 && eta.minutes <= 20, `got ${eta.minutes}`)
  assert.equal((await call('GET', `/v1/members/${gusId}/eta?from=${gusId}`, admin.token)).status, 400)

  // a stub OSRM
  const seen: string[] = []
  const router = createServer((req, res) => {
    seen.push(req.url ?? '')
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({ code: 'Ok', routes: [{ duration: 1260, distance: 15000 }] }))
  })
  await new Promise<void>((ok) => router.listen(0, '127.0.0.1', ok))
  app.ctx.config.routingUrl = `http://127.0.0.1:${(router.address() as AddressInfo).port}`
  const routed = (await call('GET', `/v1/members/${halId}/eta?from=${gusId}`, gus.token)).body
  assert.deepEqual([routed.method, routed.minutes, routed.distance_m], ['route', 21, 15000])
  assert.match(seen[0], /^\/route\/v1\/driving\/10,45;10,45\.09\?/) // lon,lat;lon,lat

  // router down: back to the estimate
  await new Promise((ok) => router.close(ok))
  assert.equal((await call('GET', `/v1/members/${halId}/eta?from=${gusId}`, gus.token)).body.method, 'estimate')
  app.ctx.config.routingUrl = undefined
})

test('creating a place records who is inside silently', async () => {
  const { call, pushed } = t
  pushed.length = 0
  const school = (await call('POST', '/v1/places', admin.token, { name: 'School', lat: 11, lon: 10, radius_m: 200 }))
    .body
  assert.equal(pushed.length, 0)
  assert.deepEqual((await member('dan')).place_ids, [school.id])
})

test('pause: drops uploads; child pause alerts admins only', async () => {
  const { call, post, fix, pushed } = t
  const kid = await t.addUser(admin.token, 'kiddo', 'child')
  const mom = await t.addUser(admin.token, 'mom')
  await withPush(mom.token, 'mom-token')
  pushed.length = 0

  assert.ok((await call('PUT', '/v1/me/sharing', kid.token, { paused: true })).body.paused_at)
  assert.deepEqual(
    pushed.map((p) => p.target),
    ['admin-token'],
  )
  assert.deepEqual((await post(kid.token, [fix(1, 1)])).body, { accepted: 0, paused: true })

  pushed.length = 0
  await call('PUT', '/v1/me/sharing', mom.token, { paused: true }) // adult: visible, no push
  assert.equal(pushed.length, 0)
  assert.equal((await lastEvent()).type, 'paused')
  assert.ok((await member('mom')).paused_at)

  assert.equal((await call('PUT', '/v1/me/sharing', kid.token, { paused: false })).body.paused_at, null)
  assert.equal((await post(kid.token, [fix(1, 1)])).body.accepted, 1)
})

test('permission revoked alerts others; stale alert fires once and clears', async () => {
  const { call, post, fix, pushed, app } = t
  const eve = await t.addUser(admin.token, 'evie')
  await call('PATCH', '/v1/devices/me', eve.token, { location_permission: 'always' })
  pushed.length = 0
  await call('PATCH', '/v1/devices/me', eve.token, { location_permission: 'denied' })
  assert.equal((await lastEvent()).type, 'permission_revoked')
  assert.equal(pushed.length, 4) // admin, bob, cat, mom have push tokens; evie herself is excluded

  await post(eve.token, [fix(5, 5)])
  await app.ctx.db.query("UPDATE devices SET last_position_at = now() - interval '2 hours' WHERE user_id = $1", [
    (await member('evie')).id,
  ])
  pushed.length = 0
  await runStaleCheck(app.ctx)
  await runStaleCheck(app.ctx) // must not alert twice
  assert.equal(pushed.length, 4)
  assert.equal((await lastEvent()).type, 'stale')
  const m = await member('evie')
  assert.equal(m.stale, true)
  assert.equal(m.location_permission, 'denied')

  await post(eve.token, [fix(5, 5)])
  assert.equal((await member('evie')).stale, false)
})

test('retention prunes positions and events; settings validate', async () => {
  const { call, app } = t
  assert.equal(
    (await call('PATCH', '/v1/settings', admin.token, { retention_days: 7, stale_minutes: 45 })).body.retention_days,
    7,
  )
  assert.equal((await call('GET', '/v1/settings', admin.token)).body.stale_minutes, 45)
  assert.equal((await call('PATCH', '/v1/settings', admin.token, { stale_minutes: 1 })).status, 400)
  assert.equal((await call('GET', '/v1/settings', admin.token)).body.units, 'metric') // the default
  assert.equal((await call('PATCH', '/v1/settings', admin.token, { units: 'imperial' })).body.units, 'imperial')
  assert.equal((await call('PATCH', '/v1/settings', admin.token, { units: 'furlongs' })).status, 400)
  assert.equal((await call('GET', '/v1/settings', admin.token)).body.units, 'imperial')

  const count = async (table: string) => (await app.ctx.db.query(`SELECT count(*)::int n FROM ${table}`)).rows[0].n
  const [p0, e0] = [await count('positions'), await count('events')]
  await app.ctx.db.query(
    "UPDATE positions SET ts = now() - interval '8 days' WHERE id = (SELECT min(id) FROM positions)",
  )
  await app.ctx.db.query("UPDATE events SET ts = now() - interval '8 days' WHERE id = (SELECT id FROM events LIMIT 1)")
  await app.ctx.db.query(
    "INSERT INTO positions (device_id, ts, lat, lon, status, reject_reason) SELECT id, now() - interval '4 days', 1, 1, 'rejected', 'stale' FROM devices LIMIT 1",
  )
  await runRetention(app.ctx)
  assert.equal(await count('positions'), p0 - 1) // the old row went; so did the rejected one older than 3 days
  assert.equal(await count('events'), e0 - 1)
})

test('member management and password change', async () => {
  const { call } = t
  const bob = await member('bob')
  assert.equal((await call('PATCH', `/v1/members/${bob.id}`, admin.token, { role: 'child' })).status, 204)
  assert.equal((await member('bob')).role, 'child')
  assert.equal((await call('PATCH', `/v1/members/${admin.id}`, admin.token, { role: 'member' })).status, 400)
  assert.equal((await call('DELETE', `/v1/members/${admin.id}`, admin.token)).status, 400)
  assert.equal((await call('DELETE', `/v1/members/${bob.id}`, admin.token)).status, 204)
  assert.equal(await member('bob'), undefined)

  assert.equal(
    (await call('PATCH', '/v1/me', admin.token, { current_password: 'wrong-wrong', new_password: 'newpassword1' }))
      .status,
    403,
  )
  assert.equal(
    (await call('PATCH', '/v1/me', admin.token, { current_password: 'password1', new_password: 'newpassword1' }))
      .status,
    204,
  )
  const login = await call('POST', '/v1/auth/login', undefined, {
    username: 'ada',
    password: 'newpassword1',
    device: { name: 'w', platform: 'web' },
  })
  assert.equal(login.status, 200)
  await call('PATCH', '/v1/me', admin.token, { current_password: 'newpassword1', new_password: 'password1' })
})

test('devices: list and revoke', async () => {
  const { call } = t
  const login = (
    await call('POST', '/v1/auth/login', undefined, {
      username: 'ada',
      password: 'password1',
      device: { name: 'Old laptop', platform: 'web' },
    })
  ).body
  const devices = (await call('GET', '/v1/devices', admin.token)).body
  assert.ok(devices.find((d: any) => d.current))
  const old = devices.find((d: any) => d.name === 'Old laptop')
  assert.equal((await call('DELETE', `/v1/devices/${old.id}`, admin.token)).status, 204)
  assert.equal((await call('GET', '/v1/me', login.token)).status, 401)
})

test('websocket: auth required, then live member updates', async () => {
  const { app, post, fix } = t
  await app.listen({ port: 0, host: '127.0.0.1' })
  const port = (app.server.address() as any).port
  const zed = await t.addUser(admin.token, 'zed')

  const open = (token: string) =>
    new Promise<{ ws: WebSocket; msgs: any[] }>((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/v1/live`)
      const msgs: any[] = []
      ws.onmessage = (e) => msgs.push(JSON.parse(String(e.data)))
      ws.onopen = () => {
        ws.send(JSON.stringify({ type: 'auth', token }))
        resolve({ ws, msgs })
      }
    })
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

  const bad = await open('hl_bad')
  await wait(200)
  assert.equal(bad.ws.readyState, WebSocket.CLOSED)

  const good = await open(admin.token)
  await wait(200)
  assert.equal(good.msgs[0].type, 'ready')
  await post(zed.token, [fix(2, 2)])
  await wait(200)
  const upd = good.msgs.find((m) => m.type === 'member.updated')
  assert.equal(upd.member.name, 'zed')
  assert.equal(upd.member.location.lat, 2)
  good.ws.close()
})

test('login upgrades a password hash made with weaker settings', async () => {
  const weak = await hashPassword('password1', { memory: 8192, passes: 1, parallelism: 1 })
  await t.app.ctx.db.query("UPDATE users SET password_hash = $1 WHERE username = 'ada'", [weak])
  const login = await t.call('POST', '/v1/auth/login', undefined, {
    username: 'ada',
    password: 'password1',
    device: { name: 'w', platform: 'web' },
  })
  assert.equal(login.status, 200)
  const { rows } = await t.app.ctx.db.query("SELECT password_hash FROM users WHERE username = 'ada'")
  assert.equal(passwordNeedsRehash(rows[0].password_hash), false)
  assert.equal(await verifyPassword('password1', rows[0].password_hash), true)
})
