import assert from 'node:assert/strict'
import { generateKeyPairSync, createVerify } from 'node:crypto'
import http from 'node:http'
import http2 from 'node:http2'
import type { AddressInfo } from 'node:net'
import { after, before, describe, test } from 'node:test'
import { loadConfig } from '../src/config.js'
import { createRelay } from '../src/server.js'
import { RelayPushProvider } from '../../server/src/push.js'

const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({
  type: 'pkcs8',
  format: 'pem',
}) as string
const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 })
const rsaPem = rsa.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string

const GOOD = 'a'.repeat(64) // APNs token that works
const DEAD = 'b'.repeat(64) // 410 Unregistered
const SEEN: { path: string; headers: http2.IncomingHttpHeaders; body: any }[] = []
const FCM_SEEN: any[] = []
let tokenFetches = 0

let apnsMock: http2.Http2Server, fcmMock: http.Server, relay: http.Server, base: string
const listen = (s: { listen: (p: number, h: string, cb: () => void) => void; address: () => any }) =>
  new Promise<number>((r) => s.listen(0, '127.0.0.1', () => r((s.address() as AddressInfo).port)))

before(async () => {
  apnsMock = http2.createServer((req, res) => {
    let data = ''
    req.on('data', (d) => (data += d))
    req.on('end', () => {
      SEEN.push({ path: req.url!, headers: req.headers, body: JSON.parse(data) })
      const token = req.url!.split('/').pop()
      const [status, reason] =
        token === DEAD ? [410, 'Unregistered'] : token === GOOD ? [200, ''] : [400, 'BadDeviceToken']
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(reason ? JSON.stringify({ reason }) : '')
    })
  })
  fcmMock = http.createServer((req, res) => {
    let data = ''
    req.on('data', (d) => (data += d))
    req.on('end', () => {
      if (req.url === '/token') {
        tokenFetches++
        res.end(JSON.stringify({ access_token: 'ya29.test', expires_in: 3600 }))
        return
      }
      const msg = JSON.parse(data).message
      FCM_SEEN.push({ auth: req.headers.authorization, msg, url: req.url })
      if (msg.token.startsWith('dead')) {
        res.writeHead(404).end('{}')
        return
      }
      res.end('{}')
    })
  })
  const apnsPort = await listen(apnsMock as any)
  const fcmPort = await listen(fcmMock as any)
  const config = loadConfig({
    RELAY_KEYS: 'secret-one, secret-two',
    RATE_PER_MINUTE: '1000',
    APNS_KEY: ec,
    APNS_KEY_ID: 'KEYID12345',
    APNS_TEAM_ID: 'TEAMID1234',
    APNS_TOPIC: 'app.test',
    APNS_HOST: `http://127.0.0.1:${apnsPort}`,
    FCM_SERVICE_ACCOUNT: JSON.stringify({
      client_email: 'sa@p.iam',
      private_key: rsaPem,
      project_id: 'proj',
      token_uri: `http://127.0.0.1:${fcmPort}/token`,
    }),
    FCM_URL: `http://127.0.0.1:${fcmPort}`,
  })
  relay = createRelay(config)
  base = `http://127.0.0.1:${await listen(relay as any)}`
})

after(() => {
  relay.close()
  apnsMock.close()
  fcmMock.close()
})

const n = (provider: string, target: string, extra = {}) => ({
  provider,
  target,
  event_id: '11111111-2222-3333-4444-555555555555',
  title: 'Hearth Locate',
  body: 'New activity',
  ...extra,
})
const push = (notifications: unknown[], key = 'secret-one') =>
  fetch(`${base}/v1/push`, {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({ notifications }),
  })

describe('auth and validation', () => {
  test('rejects a missing or wrong key', async () => {
    assert.equal((await push([n('apns', GOOD)], 'nope')).status, 401)
    assert.equal((await fetch(`${base}/v1/push`, { method: 'POST', body: '{}' })).status, 401)
  })
  test('accepts any configured key', async () => assert.equal((await push([], 'secret-two')).status, 200))
  test('rejects malformed bodies', async () => {
    assert.equal((await push([{ provider: 'sms', target: 'x', event_id: 'e', title: 't', body: 'b' }])).status, 400)
    assert.equal((await push([n('apns', GOOD, { body: '' })])).status, 400)
    const r = await fetch(`${base}/v1/push`, {
      method: 'POST',
      headers: { authorization: 'Bearer secret-one' },
      body: 'not json',
    })
    assert.equal(r.status, 400)
  })
  test('healthz', async () =>
    assert.deepEqual(await (await fetch(`${base}/healthz`)).json(), { ok: true, apns: true, fcm: true }))
})

describe('APNs', () => {
  test('sends an alert with mutable-content and event_id beside aps', async () => {
    SEEN.length = 0
    const j = await (await push([n('apns', GOOD)])).json()
    assert.deepEqual(j, { sent: 1, failed: 0, invalid_targets: [] })
    const s = SEEN[0]
    assert.equal(s.path, `/3/device/${GOOD}`)
    assert.equal(s.headers['apns-topic'], 'app.test')
    assert.equal(s.headers['apns-push-type'], 'alert')
    assert.match(String(s.headers.authorization), /^bearer [\w-]+\.[\w-]+\.[\w-]+$/)
    assert.deepEqual(s.body, {
      aps: { alert: { title: 'Hearth Locate', body: 'New activity' }, 'mutable-content': 1, sound: 'default' },
      event_id: '11111111-2222-3333-4444-555555555555',
    })
  })
  test('reports dead and unknown tokens as invalid, keeps going', async () => {
    const j = await (
      await push([n('apns', DEAD), n('apns', GOOD), n('apns', 'c'.repeat(64)), n('apns', '../etc/passwd')])
    ).json()
    assert.equal(j.sent, 1)
    assert.deepEqual(j.invalid_targets.sort(), [DEAD, 'c'.repeat(64), '../etc/passwd'].sort())
  })
})

describe('FCM', () => {
  test('sends a high-priority data-only message with a service-account token', async () => {
    FCM_SEEN.length = 0
    const token = 't'.repeat(30)
    const j = await (await push([n('fcm', token)])).json()
    assert.equal(j.sent, 1)
    assert.equal(FCM_SEEN[0].url, '/v1/projects/proj/messages:send')
    assert.equal(FCM_SEEN[0].auth, 'Bearer ya29.test')
    assert.deepEqual(FCM_SEEN[0].msg, {
      token,
      data: { event_id: '11111111-2222-3333-4444-555555555555', title: 'Hearth Locate', body: 'New activity' },
      android: { priority: 'HIGH' },
    })
    await push([n('fcm', token)])
    assert.equal(tokenFetches, 1, 'access token is cached')
  })
  test('reports unregistered tokens as invalid', async () => {
    const dead = 'dead' + 'x'.repeat(30)
    assert.deepEqual((await (await push([n('fcm', dead)])).json()).invalid_targets, [dead])
  })
})

test('a provider that is not configured counts as failed, not invalid', async () => {
  const bare = createRelay(loadConfig({}))
  const port = await listen(bare as any)
  const j = await (
    await fetch(`http://127.0.0.1:${port}/v1/push`, {
      method: 'POST',
      body: JSON.stringify({ notifications: [n('apns', GOOD)] }),
    })
  ).json()
  assert.deepEqual(j, { sent: 0, failed: 1, invalid_targets: [] })
  bare.close()
})

test("the Hearth server's own RelayPushProvider works against it, and learns which tokens are dead", async () => {
  const provider = new RelayPushProvider(base, 'secret-two', { warn: () => assert.fail('relay call failed') })
  const invalid = await provider.send([
    { provider: 'apns', target: GOOD, event_id: 'e1' },
    { provider: 'apns', target: DEAD, event_id: 'e1' },
  ])
  assert.deepEqual(invalid, [DEAD])
})
