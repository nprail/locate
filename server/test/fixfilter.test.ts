import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEFAULT_PARAMS, ingest, type Fix, type FilterState } from '../src/fixfilter.js'

const NOW = Date.UTC(2026, 0, 1)
const P = DEFAULT_PARAMS
const at = (sec: number, lat: number, lon: number, acc = 10): Fix => ({
  ts: NOW - 12 * 3_600_000 + sec * 1000,
  lat,
  lon,
  acc,
})
const fresh = (): FilterState => ({ pending: [] })
const run = (s: FilterState, f: Fix) => ingest(s, f, NOW, P)
const kind = (s: FilterState, f: Fix) => {
  const v = run(s, f)
  return v.kind === 'reject' ? `reject:${v.reason}` : v.kind
}

// Indiana and Antarctica
const HOME = [40.0, -86.0] as const
const FAR = [-78.0, 20.0] as const

test('walking is accepted every time', () => {
  const s = fresh()
  for (let i = 0; i < 20; i++) assert.equal(kind(s, at(i * 10, HOME[0] + i * 0.000126, HOME[1])), 'accept') // 14 m / 10 s
})

test('Indiana to Antarctica in 5 s is held; the same jump confirmed over 30+ s is accepted', () => {
  const s = fresh()
  run(s, at(0, ...HOME))
  assert.equal(kind(s, at(5, ...FAR)), 'hold')
  assert.equal(kind(s, at(15, ...FAR)), 'hold')
  const v = run(s, at(40, ...FAR))
  assert.equal(v.kind, 'accept')
  assert.equal(v.kind === 'accept' && v.fixes.length, 3)
  assert.equal(s.anchor?.lat, FAR[0])
  assert.deepEqual(s.pending, [])
})

test('a burst of bad fixes inside 30 s is not enough', () => {
  const s = fresh()
  run(s, at(0, ...HOME))
  for (const sec of [5, 10, 15, 20]) assert.equal(kind(s, at(sec, ...FAR)), 'hold')
})

test('a single spike is held, then discarded when the next fix is plausible against the anchor', () => {
  const s = fresh()
  run(s, at(0, ...HOME))
  assert.equal(kind(s, at(30, HOME[0] + 0.03, HOME[1])), 'hold') // 3.3 km in 30 s
  assert.equal(kind(s, at(40, HOME[0] + 0.0001, HOME[1])), 'accept')
  assert.deepEqual(s.pending, [])
})

test('after a long gap a distant fix is plausible; a vague fix never anchors', () => {
  const s = fresh()
  run(s, at(0, ...HOME))
  assert.equal(kind(s, at(6 * 3600, HOME[0] + 7, HOME[1])), 'accept') // ~780 km in 6 h
  assert.equal(kind(fresh(), at(0, ...HOME, 1800)), 'reject:low_accuracy')
})

test('an airliner is held for three fixes, then accepted', () => {
  const s = fresh()
  run(s, at(0, ...HOME))
  const step = (n: number) => at(100 + n * 10, HOME[0] + 0.5 + n * 0.0225, HOME[1]) // 2.5 km per 10 s = 250 m/s
  assert.equal(kind(s, step(0)), 'hold')
  assert.equal(kind(s, step(1)), 'hold')
  assert.equal(kind(s, step(2)), 'hold')
  assert.equal(kind(s, step(3)), 'accept')
})

test('invalid, duplicate and out-of-order fixes are rejected', () => {
  const s = fresh()
  assert.equal(kind(s, at(0, 0, 0)), 'reject:invalid')
  assert.equal(kind(s, at(0, 95, 0)), 'reject:invalid')
  assert.equal(kind(s, at(0, ...HOME, 0)), 'reject:invalid') // no accuracy
  assert.equal(kind(s, at(0, NaN, 0)), 'reject:invalid')
  assert.equal(kind(s, { ts: NOW + 61_000, lat: 1, lon: 1, acc: 5 }), 'reject:invalid') // from the future
  assert.equal(kind(s, at(10, ...HOME)), 'accept')
  assert.equal(kind(s, at(10, ...HOME)), 'reject:stale')
  assert.equal(kind(s, at(5, ...HOME)), 'reject:stale')
})

test('a stale chain is dropped and cannot combine with new data', () => {
  const s = fresh()
  run(s, at(0, ...HOME))
  run(s, at(5, ...FAR))
  run(s, at(15, ...FAR))
  assert.equal(kind(s, at(15 + 601, ...FAR)), 'hold') // the old chain expired: this starts a new one
  assert.equal(s.pending.length, 1)
})

test('interleaved good and far fixes never move the anchor to the far location', () => {
  const s = fresh()
  run(s, at(0, ...HOME))
  for (let i = 1; i < 40; i++) {
    const far = i % 2 === 1
    const [lat, lon] = far ? FAR : HOME
    run(s, at(i * 5, lat, lon))
    assert.ok(Math.abs((s.anchor?.lat ?? 0) - HOME[0]) < 1)
  }
})

test('any sequence of plausible fixes is accepted, and a shuffled batch sorted by time gives the same result', () => {
  const fixes = Array.from({ length: 30 }, (_, i) => at(i * 10, HOME[0] + i * 0.0003, HOME[1] + (i % 3) * 0.0001))
  const play = (list: Fix[]) => {
    const s = fresh()
    return list.map((f) => kind(s, f))
  }
  assert.deepEqual(play(fixes), Array(30).fill('accept'))
  const shuffled = [...fixes].sort(() => Math.random() - 0.5)
  assert.deepEqual(play([...shuffled].sort((a, b) => a.ts - b.ts)), play(fixes))
})

test('a constant far-away stream is accepted within the confirmation count and span', () => {
  const s = fresh()
  run(s, at(0, ...HOME))
  const results = Array.from({ length: 6 }, (_, i) => kind(s, at(5 + i * 10, ...FAR)))
  assert.deepEqual(results, ['hold', 'hold', 'hold', 'accept', 'accept', 'accept'])
})
