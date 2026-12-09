/** Typed fetch wrapper + the API's data shapes (see docs/API.md and docs/openapi.yaml). */

export type Role = 'admin' | 'member' | 'child'

export interface Member {
  id: string
  name: string
  role: Role
  paused_at: string | null
  stale: boolean
  location_permission: 'always' | 'while_in_use' | 'denied' | null
  place_ids: string[]
  location: {
    lat: number
    lon: number
    accuracy: number | null
    speed: number | null
    battery: number | null
    at: string
  } | null
}
export interface Place {
  id: string
  name: string
  lat: number
  lon: number
  radius_m: number
}
export interface EventItem {
  id: string
  user_id: string
  place_id: string | null
  place_name: string | null
  type: string
  ts: string
}
export interface Settings {
  name: string
  retention_days: number
  stale_minutes: number
}
export interface Device {
  id: string
  name: string
  platform: string
  last_seen: string
  current: boolean
}
export interface Track {
  ts: string
  lat: number
  lon: number
  accuracy: number | null
  speed: number | null
  battery: number | null
}
export interface AppConfig {
  needs_setup: boolean
  map_style_url: string
}
export interface Session {
  token: string
  user: { id: string; name: string; role: Role }
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message)
  }
}

const KEY = 'hearth.token'
export const tokenStore = {
  get: () => localStorage.getItem(KEY),
  set: (t: string) => localStorage.setItem(KEY, t),
  clear: () => localStorage.removeItem(KEY),
}

export async function api<T = void>(method: string, path: string, body?: unknown): Promise<T> {
  const token = tokenStore.get()
  const res = await fetch(path, {
    method,
    headers: {
      ...(body !== undefined && { 'content-type': 'application/json' }),
      ...(token && { authorization: `Bearer ${token}` }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (res.status === 204) return undefined as T
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    // A revoked/expired token on an authenticated call means we're signed out.
    if (res.status === 401 && token && !path.startsWith('/v1/auth/'))
      window.dispatchEvent(new Event('hearth:signed-out'))
    throw new ApiError(res.status, data.error ?? 'error', data.message ?? `Request failed (${res.status})`)
  }
  return data as T
}

export const webDevice = { name: 'Web browser', platform: 'web' as const }
