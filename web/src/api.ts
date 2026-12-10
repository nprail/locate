/** Typed fetch wrapper + the API's data shapes (see docs/API.md and docs/openapi.yaml). */

export type Role = 'admin' | 'member' | 'child'

export interface Member {
  id: string
  name: string
  role: Role
  paused_at: string | null
  avatar_at: string | null // when the profile photo last changed; null = no photo
  stale: boolean
  location_permission: 'always' | 'while_in_use' | 'denied' | null
  place_ids: string[]
  trip_since: string | null // set while the person is on a trip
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
  trip_retention_days: number | null // null = keep trips forever
  stale_minutes: number
}
export type TripMode = 'walk' | 'bike' | 'drive'
export interface Trip {
  id: string
  user_id: string
  status: 'active' | 'done'
  mode: TripMode | null // null until the trip ends
  started_at: string
  ended_at: string | null
  distance_m: number
  max_speed: number // m/s
  start_lat: number
  start_lon: number
  start_place: string | null
  end_lat: number | null
  end_lon: number | null
  end_place: string | null
}
export interface TripDetail extends Trip {
  path: [number, number][] // [lat, lon], simplified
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
      ...(body !== undefined && { 'content-type': body instanceof Blob ? body.type : 'application/json' }),
      ...(token && { authorization: `Bearer ${token}` }),
    },
    body: body === undefined ? undefined : body instanceof Blob ? body : JSON.stringify(body),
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

// --- Profile photos ---------------------------------------------------------------------------------
// The image endpoint needs the bearer token, which an <img src> can't send, so fetch it and use an object URL.
// `at` is the member's avatar_at: a new photo means a new key, so the cache never goes stale.

const avatars = new Map<string, Promise<string | null>>()
const avatarUrls = new Map<string, string>() // the same cache, once loaded, for code that can't await

/** The loaded photo's object URL, if we already have it. */
export const cachedAvatar = (id: string, at: string | null) => (at ? avatarUrls.get(`${id}|${at}`) : undefined)

export function loadAvatar(id: string, at: string | null): Promise<string | null> {
  if (!at) return Promise.resolve(null)
  const key = `${id}|${at}`
  let p = avatars.get(key)
  if (!p) {
    const token = tokenStore.get()
    p = fetch(`/v1/members/${id}/avatar`, { headers: token ? { authorization: `Bearer ${token}` } : {} })
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => {
        if (!b) return null
        const url = URL.createObjectURL(b)
        avatarUrls.set(key, url)
        return url
      })
      .catch(() => null)
    avatars.set(key, p)
  }
  return p
}

/** Centre-crop to a square and shrink to 256 px, as a JPEG small enough for the server's limit. */
export async function resizeAvatar(file: File): Promise<Blob> {
  const bmp = await createImageBitmap(file)
  const side = Math.min(bmp.width, bmp.height)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 256
  canvas.getContext('2d')!.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, 256, 256)
  bmp.close()
  return new Promise((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(new Error('Could not read that image'))), 'image/jpeg', 0.85))
}
