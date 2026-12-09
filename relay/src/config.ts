import { readFileSync } from 'node:fs'

export interface Config {
  port: number
  /** Bearer keys accepted from servers. Empty = open relay (fine for a private one, not for a public one). */
  keys: string[]
  /** Max requests per minute per key (or per IP when no keys are configured). */
  ratePerMinute: number
  apns?: {
    key: string
    keyId: string
    teamId: string
    topic: string
    env: 'production' | 'sandbox' | 'auto'
    host?: string
  }
  fcm?: { clientEmail: string; privateKey: string; projectId: string; tokenUri: string; url: string }
}

/** A secret given inline (`NAME`) or as a file path (`NAME_FILE`). */
function secret(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const file = env[`${name}_FILE`]
  return file ? readFileSync(file, 'utf8') : env[name] || undefined
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const config: Config = {
    port: Number(env.PORT ?? 8081),
    keys: (env.RELAY_KEYS ?? '')
      .split(',')
      .map((k) => k.trim())
      .filter(Boolean),
    ratePerMinute: Number(env.RATE_PER_MINUTE ?? 600),
  }

  // Inline PEMs in env files often have literal "\n" in place of newlines.
  const apnsKey = secret(env, 'APNS_KEY')?.replace(/\\n/g, '\n')
  if (apnsKey) {
    for (const n of ['APNS_KEY_ID', 'APNS_TEAM_ID', 'APNS_TOPIC'])
      if (!env[n]) throw new Error(`${n} is required with APNS_KEY`)
    config.apns = {
      key: apnsKey,
      keyId: env.APNS_KEY_ID!,
      teamId: env.APNS_TEAM_ID!,
      topic: env.APNS_TOPIC!,
      // Debug builds get sandbox tokens, App Store/TestFlight builds get production ones. "auto" tries both.
      env: (env.APNS_ENV || 'auto') as 'production' | 'sandbox' | 'auto',
      host: env.APNS_HOST,
    }
  }

  const fcmJson = secret(env, 'FCM_SERVICE_ACCOUNT')
  if (fcmJson) {
    const sa = JSON.parse(fcmJson)
    config.fcm = {
      clientEmail: sa.client_email,
      privateKey: sa.private_key,
      projectId: sa.project_id,
      tokenUri: sa.token_uri ?? 'https://oauth2.googleapis.com/token',
      url: env.FCM_URL ?? 'https://fcm.googleapis.com',
    }
  }
  return config
}
