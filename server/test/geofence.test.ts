import assert from 'node:assert/strict'
import { test } from 'node:test'
import { haversineM, nextInside } from '../src/geofence.js'

test('haversine: ~111.2 km per degree of latitude', () => {
  const d = haversineM({ lat: 0, lon: 0 }, { lat: 1, lon: 0 })
  assert.ok(Math.abs(d - 111195) < 100, `got ${d}`)
  assert.equal(haversineM({ lat: 40, lon: -75 }, { lat: 40, lon: -75 }), 0)
})

test('enter at the radius, leave only past radius + margin', () => {
  assert.equal(nextInside(false, 99, 100, 10), true)
  assert.equal(nextInside(false, 101, 100, 10), false)
  assert.equal(nextInside(true, 120, 100, 10), true) // inside the 25 m hysteresis band
  assert.equal(nextInside(true, 126, 100, 10), false)
  assert.equal(nextInside(true, 155, 100, 60), true) // margin grows with accuracy
})

test('inaccurate fixes never change state', () => {
  assert.equal(nextInside(true, 5000, 100, 500), true)
  assert.equal(nextInside(false, 1, 100, 500), false)
})
