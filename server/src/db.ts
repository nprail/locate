import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import pg from 'pg'

export type Db = pg.Pool

export const createDb = (url: string): Db => new pg.Pool({ connectionString: url })

/** Run `fn` inside a transaction on one connection. */
export async function tx<T>(db: Db, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await db.connect()
  try {
    await c.query('BEGIN')
    const out = await fn(c)
    await c.query('COMMIT')
    return out
  } catch (e) {
    await c.query('ROLLBACK')
    throw e
  } finally {
    c.release()
  }
}

/** Apply each migrations/*.sql file once, in filename order. */
export async function migrate(db: Db, dir = join(import.meta.dirname, '..', 'migrations')) {
  await db.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY)')
  const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort()
  for (const name of files) {
    await tx(db, async (c) => {
      await c.query('SELECT pg_advisory_xact_lock(7243)') // safe if two instances boot together
      const done = await c.query('SELECT 1 FROM schema_migrations WHERE name = $1', [name])
      if (done.rowCount) return
      await c.query(await readFile(join(dir, name), 'utf8'))
      await c.query('INSERT INTO schema_migrations (name) VALUES ($1)', [name])
    })
  }
}
