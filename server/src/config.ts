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
  inviteTtlHours: number
  rateLimitMax: number // per IP per minute, whole API
  authRateLimitMax: number // per IP per minute, login/setup/join
  logLevel: string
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
    inviteTtlHours: Number(env.INVITE_TTL_HOURS ?? 168),
    rateLimitMax: Number(env.RATE_LIMIT_MAX ?? 600),
    authRateLimitMax: Number(env.AUTH_RATE_LIMIT_MAX ?? 10),
    logLevel: env.LOG_LEVEL ?? 'info',
  }
}
