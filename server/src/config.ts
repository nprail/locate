import { DEFAULT_PARAMS, type FilterParams } from './fixfilter.js'

/** All configuration comes from environment variables. Documented in docs/CONFIGURATION.md. */
export interface Config {
  port: number
  host: string
  databaseUrl: string
  /** Public URL users reach the server at (used to build invite links). */
  publicUrl: string
  /** Fastify `trustProxy` value: which peers may set X-Forwarded-* headers. */
  trustedProxies: string[]
  /** Directory with the built web app; served if it exists. */
  webDir: string
  mapStyleUrl: string
  /** Push relay. Unset = pushes are only logged. */
  pushRelayUrl?: string
  pushRelayKey?: string
  /** Optional self-hosted OSRM-compatible router for drive times. Unset = a straight-line estimate. */
  routingUrl?: string
  inviteTtlHours: number
  rateLimitMax: number // per IP per minute, whole API
  authRateLimitMax: number // per IP per minute, login/setup/join
  logLevel: string
  /** Outlier rejection for uploaded location fixes. */
  fixFilter: FilterParams
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const databaseUrl = env.DATABASE_URL
  if (!databaseUrl) throw new Error('DATABASE_URL is required')
  const port = Number(env.PORT ?? 8080)
  return {
    port,
    host: env.HOST ?? '0.0.0.0',
    databaseUrl,
    publicUrl: (env.PUBLIC_URL ?? `http://localhost:${port}`).replace(/\/$/, ''),
    trustedProxies: (env.TRUSTED_PROXIES ?? 'loopback,linklocal,uniquelocal')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    webDir: env.WEB_DIR ?? 'web-dist',
    mapStyleUrl: env.MAP_STYLE_URL ?? 'https://tiles.openfreemap.org/styles/positron',
    pushRelayUrl: env.PUSH_RELAY_URL || undefined,
    pushRelayKey: env.PUSH_RELAY_KEY || undefined,
    routingUrl: env.ROUTING_URL?.replace(/\/$/, '') || undefined,
    inviteTtlHours: Number(env.INVITE_TTL_HOURS ?? 168),
    rateLimitMax: Number(env.RATE_LIMIT_MAX ?? 600),
    authRateLimitMax: Number(env.AUTH_RATE_LIMIT_MAX ?? 10),
    logLevel: env.LOG_LEVEL ?? 'info',
    fixFilter: {
      maxSpeed: Number(env.FIX_MAX_SPEED_MS ?? DEFAULT_PARAMS.maxSpeed),
      maxAccuracy: Number(env.FIX_MAX_ACCURACY_M ?? DEFAULT_PARAMS.maxAccuracy),
      confirmFixes: Number(env.FIX_CONFIRM_FIXES ?? DEFAULT_PARAMS.confirmFixes),
      confirmMs: Number(env.FIX_CONFIRM_SECONDS ?? DEFAULT_PARAMS.confirmMs / 1000) * 1000,
      pendingTtlMs: Number(env.FIX_PENDING_TTL_SECONDS ?? DEFAULT_PARAMS.pendingTtlMs / 1000) * 1000,
      maxFutureMs: Number(env.FIX_MAX_FUTURE_SECONDS ?? DEFAULT_PARAMS.maxFutureMs / 1000) * 1000,
      pendingCap: Number(env.FIX_PENDING_CAP ?? DEFAULT_PARAMS.pendingCap),
    },
  }
}
