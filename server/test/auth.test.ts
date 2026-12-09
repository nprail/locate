import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DUMMY_HASH, hashPassword, PASSWORD_PARAMS, passwordNeedsRehash, verifyPassword } from '../src/auth.js'

test('hashes are argon2id PHC strings with a fresh salt each time', async () => {
  const a = await hashPassword('correct horse')
  const b = await hashPassword('correct horse')
  assert.match(a, /^\$argon2id\$v=19\$m=65536,t=3,p=1\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/)
  assert.notEqual(a, b)
})

test('verifies the right password and rejects wrong, empty and garbage', async () => {
  const h = await hashPassword('correct horse')
  assert.equal(await verifyPassword('correct horse', h), true)
  assert.equal(await verifyPassword('correct horsf', h), false)
  assert.equal(await verifyPassword('', h), false)
  assert.equal(await verifyPassword('x', 'not a hash'), false)
  assert.equal(await verifyPassword('x', 'aa:bb'), false) // the old scrypt format is not accepted
})

test('the dummy hash is well formed and never matches', async () => {
  assert.equal(await verifyPassword('anything', DUMMY_HASH), false)
  assert.equal(passwordNeedsRehash(DUMMY_HASH), false) // same cost as a real hash
})

test('hashes made with other settings still verify, and are flagged for upgrade', async () => {
  const weak = await hashPassword('pw', { memory: 8192, passes: 1, parallelism: 1 })
  assert.equal(await verifyPassword('pw', weak), true)
  assert.equal(passwordNeedsRehash(weak), true)
  assert.equal(passwordNeedsRehash(await hashPassword('pw', PASSWORD_PARAMS)), false)
  assert.equal(passwordNeedsRehash('garbage'), true)
})
