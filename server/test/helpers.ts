import pg from 'pg'
import { buildApp } from '../src/app.js'
import { loadConfig } from '../src/config.js'
import type { PushMessage } from '../src/push.js'

// A separate database from the dev/demo one: every test run drops and recreates its schema.
const DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgres://hearth:hearth@localhost:54329/hearth_test'
const dbName = new URL(DATABASE_URL).pathname.slice(1)
if (!/test/i.test(dbName))
  throw new Error(`Refusing to run tests on database "${dbName}": tests wipe it, so its name must contain "test".`)

/** Fresh empty database + app. Pushes are captured in `pushed` instead of sent. */
export async function testApp() {
  // Create the test database on first use (via the server's maintenance database).
  const maint = new pg.Client({
    connectionString: Object.assign(new URL(DATABASE_URL), { pathname: '/postgres' }).toString(),
  })
  await maint.connect()
  if (!(await maint.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName])).rowCount)
    await maint.query(`CREATE DATABASE "${dbName}"`)
  await maint.end()

  const admin = new pg.Client({ connectionString: DATABASE_URL })
  await admin.connect()
  await admin.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public')
  await admin.end()

  const app = await buildApp(
    loadConfig({
      DATABASE_URL,
      LOG_LEVEL: 'silent',
      AUTH_RATE_LIMIT_MAX: '1000',
      WEB_DIR: '/nonexistent',
      FIX_MAX_SPEED_MS: '1e9', // tests teleport between fixes one second apart; the filter tests switch the defaults on
    }),
    { jobs: false },
  )
  const pushed: PushMessage[] = []
  app.ctx.push = { send: async (m) => (pushed.push(...m), []) }

  type Res = { status: number; body: any }
  const call = async (method: string, url: string, token?: string, payload?: unknown): Promise<Res> => {
    const res = await app.inject({
      method: method as any,
      url,
      payload: payload as any,
      headers: token ? { authorization: `Bearer ${token}` } : {},
    })
    return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null }
  }

  const phone = { name: 'Phone', platform: 'ios' }
  /** Create the admin via first-run setup. */
  const setup = async () => {
    const r = await call('POST', '/v1/setup', undefined, {
      household_name: 'Home',
      name: 'Ada',
      username: 'ada',
      password: 'password1',
      device: phone,
    })
    return { token: r.body.token as string, id: r.body.user.id as string }
  }
  /** Invite and create another user; returns their token and id. */
  const addUser = async (adminToken: string, username: string, role = 'member') => {
    const inv = await call('POST', '/v1/invites', adminToken, { role })
    const token = inv.body.token as string
    const r = await call('POST', `/v1/invites/${token}/accept`, undefined, {
      name: username,
      username,
      password: 'password1',
      device: phone,
    })
    return { token: r.body.token as string, id: r.body.user.id as string }
  }
  // Each fix gets a later timestamp than the last (all safely in the past), like a real device.
  let tick = Date.now() - 600_000
  const skip = (ms: number) => void (tick += ms)
  const fix = (lat: number, lon: number, extra: object = {}) => ({
    ts: new Date((tick += 1000)).toISOString(),
    lat,
    lon,
    accuracy: 10,
    ...extra,
  })
  const post = (token: string, positions: object[]) => call('POST', '/v1/positions', token, { positions })

  return { app, call, pushed, setup, addUser, fix, skip, post }
}
