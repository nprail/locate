import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import rateLimit from '@fastify/rate-limit'
import fastifyStatic from '@fastify/static'
import websocket from '@fastify/websocket'
import Fastify from 'fastify'
import { ZodError } from 'zod'
import type { Config } from './config.js'
import type { Ctx } from './context.js'
import { createDb, migrate } from './db.js'
import { HttpError } from './errors.js'
import { startJobs } from './jobs.js'
import { Hub } from './live.js'
import { createPushProvider } from './push.js'
import authRoutes from './routes/auth.js'
import eventRoutes from './routes/events.js'
import liveRoutes from './routes/live.js'
import meRoutes from './routes/me.js'
import memberRoutes from './routes/members.js'
import placeRoutes from './routes/places.js'
import positionRoutes from './routes/positions.js'
import tripRoutes from './routes/trips.js'

export async function buildApp(config: Config, opts: { jobs?: boolean } = {}) {
  const app = Fastify({
    logger: { level: config.logLevel },
    trustProxy: config.trustedProxies,
    bodyLimit: 64 * 1024, // small by default; /v1/positions raises it for batches
  })

  const db = createDb(config.databaseUrl)
  await migrate(db)
  const ctx: Ctx = { config, db, hub: new Hub(), push: createPushProvider(config, app.log), log: app.log }
  app.decorate('ctx', ctx)

  await app.register(rateLimit, { max: config.rateLimitMax, timeWindow: '1 minute' })
  await app.register(websocket)
  // Profile photos are uploaded as the raw image bytes (see routes/me.ts).
  app.addContentTypeParser(['image/jpeg', 'image/png', 'image/webp'], { parseAs: 'buffer' }, (_req, body, done) =>
    done(null, body),
  )

  app.setErrorHandler((err: any, req, reply) => {
    if (err instanceof ZodError)
      return reply.code(400).send({
        error: 'invalid_request',
        message: err.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '),
      })
    if (err instanceof HttpError) return reply.code(err.status).send({ error: err.code, message: err.message })
    if (err.statusCode && err.statusCode < 500)
      return reply.code(err.statusCode).send({ error: err.code ?? 'error', message: err.message })
    req.log.error(err)
    return reply.code(500).send({ error: 'internal', message: 'Internal server error' })
  })

  app.get('/healthz', async () => {
    await db.query('SELECT 1')
    return { ok: true }
  })

  for (const routes of [
    authRoutes,
    meRoutes,
    memberRoutes,
    placeRoutes,
    eventRoutes,
    positionRoutes,
    tripRoutes,
    liveRoutes,
  ])
    await app.register(routes)

  // Serve the built web app (with SPA fallback) if present.
  const webDir = resolve(config.webDir)
  if (existsSync(webDir)) {
    await app.register(fastifyStatic, { root: webDir, wildcard: false })
    app.setNotFoundHandler((req, reply) =>
      req.method === 'GET' && !req.url.startsWith('/v1/')
        ? reply.sendFile('index.html')
        : reply.code(404).send({ error: 'not_found', message: 'Not found' }),
    )
  }

  const stopJobs = opts.jobs === false ? () => {} : startJobs(ctx)
  app.addHook('onClose', async () => {
    stopJobs()
    await db.end()
  })
  return app
}
