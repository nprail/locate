/**
 * Fills an EMPTY server with a demo household and a day of movement, through the public API.
 *   npm run seed:demo -w server            (API on http://localhost:8080, or pass BASE_URL)
 * Everyone's password is "demo-password". Handy for screenshots and for developing the apps.
 */
const BASE = process.env.BASE_URL ?? 'http://localhost:8080'
const PASSWORD = 'demo-password'

async function call(method: string, path: string, token?: string, body?: unknown) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  })
  const data = res.status === 204 ? null : await res.json()
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(data)}`)
  return data
}

if (!(await call('GET', '/v1/config')).needs_setup)
  throw new Error('Server already has users; seed an empty database only.')

const admin = await call('POST', '/v1/setup', undefined, {
  household_name: 'The Parkers',
  name: 'Noah Parker',
  username: 'noah',
  password: PASSWORD,
  device: { name: "Noah's iPhone", platform: 'ios' },
})

const places = [
  { name: 'Home', lat: 45.5231, lon: -122.6765, radius_m: 120 },
  { name: 'Maple Elementary', lat: 45.5352, lon: -122.6589, radius_m: 180 },
  { name: "Noah's Office", lat: 45.5152, lon: -122.6784, radius_m: 150 },
  { name: 'Grace Church', lat: 45.5287, lon: -122.6502, radius_m: 200 },
]
const at = (name: string) => places.find((p) => p.name === name)!
for (const p of places) await call('POST', '/v1/places', admin.token, p)

// A key frame: minutes ago, where, and speed (m/s). Positions are interpolated between them.
type Key = [number, { lat: number; lon: number }, number?]
const stay = (minsAgo: number, p: { lat: number; lon: number }): Key => [minsAgo, p, 0]
const away = (lat: number, lon: number) => ({ lat, lon })
const coffee = away(45.5185, -122.6701)
const park = away(45.53, -122.668)

const people: {
  name: string
  username: string
  role: string
  battery: [number, number]
  keys: Key[]
  paused?: boolean
}[] = [
  {
    name: 'Noah Parker',
    username: 'noah',
    role: 'admin',
    battery: [0.9, 0.64],
    keys: [
      stay(600, at('Home')),
      stay(540, at('Home')),
      [520, away(45.5195, -122.677), 11],
      stay(500, at("Noah's Office")),
      stay(200, at("Noah's Office")),
      [190, coffee, 9],
      stay(150, coffee),
      [140, away(45.523, -122.674), 12],
      [3, away(45.5229, -122.6762), 6],
    ],
  },
  {
    name: 'Jen Parker',
    username: 'jen',
    role: 'member',
    battery: [0.8, 0.51],
    keys: [
      stay(600, at('Home')),
      stay(420, at('Home')),
      [400, away(45.5262, -122.66), 12],
      stay(380, at('Grace Church')),
      stay(300, at('Grace Church')),
      [285, park, 9],
      stay(240, park),
      [225, at('Home'), 12],
      stay(0, at('Home')),
    ],
  },
  {
    name: 'Mia Parker',
    username: 'mia',
    role: 'child',
    battery: [0.55, 0.14],
    keys: [
      stay(600, at('Home')),
      stay(500, at('Home')),
      [490, away(45.53, -122.668), 9],
      stay(470, at('Maple Elementary')),
      stay(0, at('Maple Elementary')),
    ],
  },
  {
    name: 'Leo Parker',
    username: 'leo',
    role: 'child',
    battery: [0.7, 0.7],
    paused: true,
    keys: [
      stay(600, at('Home')),
      stay(500, at('Home')),
      [490, away(45.53, -122.668), 9],
      stay(470, at('Maple Elementary')),
      stay(200, at('Maple Elementary')),
      [190, at('Home'), 10],
      stay(120, at('Home')),
    ],
  },
]

const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const jitter = (n: number) => (Math.random() - 0.5) * n

for (const person of people) {
  let token = admin.token
  if (person.username !== 'noah') {
    const inv = await call('POST', '/v1/invites', admin.token, { role: person.role })
    const joined = await call('POST', `/v1/invites/${inv.token}/accept`, undefined, {
      name: person.name,
      username: person.username,
      password: PASSWORD,
      device: { name: `${person.name.split(' ')[0]}'s phone`, platform: 'ios' },
    })
    token = joined.token
  }
  await call('PATCH', '/v1/devices/me', token, {
    location_permission: person.username === 'mia' ? 'while_in_use' : 'always',
  })

  // Sample every 2 minutes along the key frames.
  const fixes: object[] = []
  const first = person.keys[0][0]
  const last = person.keys[person.keys.length - 1][0]
  for (let m = first; m >= last; m -= 2) {
    const i = person.keys.findIndex((k, idx) => k[0] >= m && (person.keys[idx + 1]?.[0] ?? -1) <= m)
    const [k0, p0, s0 = 0] = person.keys[i]
    const [k1, p1] = person.keys[Math.min(i + 1, person.keys.length - 1)]
    const t = k0 === k1 ? 0 : (k0 - m) / (k0 - k1)
    const moving = s0 > 0
    fixes.push({
      ts: new Date(Date.now() - m * 60_000).toISOString(),
      lat: lerp(p0.lat, p1.lat, t) + jitter(moving ? 0.00004 : 0.00002),
      lon: lerp(p0.lon, p1.lon, t) + jitter(moving ? 0.00004 : 0.00002),
      accuracy: 6 + Math.random() * 8,
      speed: moving ? s0 + jitter(2) : 0,
      battery: lerp(person.battery[0], person.battery[1], (first - m) / (first - last || 1)),
    })
  }
  for (let i = 0; i < fixes.length; i += 400)
    await call('POST', '/v1/positions', token, { positions: fixes.slice(i, i + 400) })
  if (person.paused) await call('PUT', '/v1/me/sharing', token, { paused: true })
}
console.log(`Seeded. Sign in at ${BASE} as noah / ${PASSWORD} (also jen, mia, leo).`)
