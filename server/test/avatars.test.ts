import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { testApp } from './helpers.js'

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(100, 1)])
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100, 2)])

let t: Awaited<ReturnType<typeof testApp>>
let ada: { token: string; id: string }
before(async () => {
  t = await testApp()
  ada = await t.setup()
})
after(() => t.app.close())

const put = (token: string, body: Buffer, type = 'image/jpeg') =>
  t.app.inject({
    method: 'PUT',
    url: '/v1/me/avatar',
    body,
    headers: { 'content-type': type, authorization: `Bearer ${token}` },
  })
const get = (token: string, id: string) =>
  t.app.inject({ method: 'GET', url: `/v1/members/${id}/avatar`, headers: { authorization: `Bearer ${token}` } })

test('upload, read back, replace and remove a profile photo', async () => {
  const bo = await t.addUser(ada.token, 'bo')
  assert.equal((await t.call('GET', '/v1/me', ada.token)).body.avatar_at, null)
  assert.equal((await get(bo.token, ada.id)).statusCode, 404)

  assert.equal((await put(ada.token, JPEG)).statusCode, 204)
  const res = await get(bo.token, ada.id) // visible to the whole household
  assert.equal(res.statusCode, 200)
  assert.equal(res.headers['content-type'], 'image/jpeg')
  assert.deepEqual(res.rawPayload, JPEG)
  const members = (await t.call('GET', '/v1/members', bo.token)).body
  assert.ok(members.find((m: any) => m.id === ada.id).avatar_at)
  assert.equal(members.find((m: any) => m.id === bo.id).avatar_at, null)

  assert.equal((await put(ada.token, PNG, 'image/png')).statusCode, 204)
  assert.equal((await get(bo.token, ada.id)).headers['content-type'], 'image/png')

  assert.equal((await t.call('DELETE', '/v1/me/avatar', ada.token)).status, 204)
  assert.equal((await get(bo.token, ada.id)).statusCode, 404)
  assert.equal((await t.call('GET', '/v1/me', ada.token)).body.avatar_at, null)
})

test('rejects things that are not small images', async () => {
  const token = ada.token
  assert.equal((await put(token, Buffer.from('<svg onload=alert(1)>'), 'image/png')).statusCode, 400) // wrong bytes for the type
  assert.equal((await put(token, Buffer.concat([JPEG, Buffer.alloc(300 * 1024)]))).statusCode, 413) // too big
  assert.equal((await put(token, JPEG, 'text/plain')).statusCode, 400) // not an image type
  assert.equal(
    (await t.app.inject({ method: 'PUT', url: '/v1/me/avatar', body: JPEG, headers: { 'content-type': 'image/jpeg' } }))
      .statusCode,
    401,
  )
  assert.equal((await t.app.inject({ method: 'GET', url: `/v1/members/${ada.id}/avatar` })).statusCode, 401)
})

test('removing a member deletes their photo', async () => {
  const bo = await t.addUser(ada.token, 'cy')
  await put(bo.token, JPEG)
  assert.equal((await t.call('DELETE', `/v1/members/${bo.id}`, ada.token)).status, 204)
  const left = await t.app.ctx.db.query('SELECT 1 FROM avatars WHERE user_id = $1', [bo.id])
  assert.equal(left.rowCount, 0)
})
