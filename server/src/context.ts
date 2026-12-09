import type { Config } from './config.js'
import type { Db } from './db.js'
import type { Hub } from './live.js'
import type { PushProvider } from './push.js'

/** Shared services, available as `app.ctx` in every route. */
export interface Ctx {
  config: Config
  db: Db
  hub: Hub
  push: PushProvider
  log: { info: (o: unknown, m?: string) => void; warn: (o: unknown, m?: string) => void }
}

declare module 'fastify' {
  interface FastifyInstance {
    ctx: Ctx
  }
}
