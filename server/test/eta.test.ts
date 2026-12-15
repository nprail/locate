import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaultSpeed, estimate } from '../src/eta.js'

const A = { lat: 40, lon: -75 }
const north = (km: number) => ({ lat: 40 + km / 111.195, lon: -75 })

test('estimate: detour factor and typical speeds by distance', () => {
  const e = estimate(A, north(10)) // 10 km straight, 13 km by road, highway-ish 15 m/s
  assert.equal(e.method, 'estimate')
  assert.ok(Math.abs(e.distance_m - 13_000) < 50)
  assert.equal(e.minutes, Math.round(13_000 / defaultSpeed(13_000) / 60))
  assert.ok(estimate(A, north(2)).minutes < estimate(A, north(40)).minutes)
})

test('estimate: a learned household speed wins; never under a minute', () => {
  assert.equal(estimate(A, north(10), 26).minutes, Math.round(13_000 / 26 / 60))
  assert.equal(estimate(A, A).minutes, 1)
})
