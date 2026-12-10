import { useEffect, useState } from 'react'
import type { EventItem, Member, Trip, TripMode } from './api'

/** Re-render every `ms` so relative times ("5 min ago") stay fresh. */
export function useNow(ms = 30_000) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms)
    return () => clearInterval(t)
  }, [ms])
  return now
}

export function timeAgo(iso: string | null | undefined, now = Date.now()) {
  if (!iso) return 'never'
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000))
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  return `${Math.floor(s / 86400)} d ago`
}

export const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

export function describeEvent(e: EventItem, name: string) {
  switch (e.type) {
    case 'arrive':
      return `${name} arrived at ${e.place_name ?? 'a place'}`
    case 'leave':
      return `${name} left ${e.place_name ?? 'a place'}`
    case 'paused':
      return `${name} paused location sharing`
    case 'resumed':
      return `${name} resumed location sharing`
    case 'stale':
      return `${name} hasn't reported in a while`
    case 'permission_revoked':
      return `${name} turned off location permission`
    default:
      return `${name}: ${e.type}`
  }
}

/** Short status line for a member. */
export function statusOf(m: Member, places: { id: string; name: string }[], now: number) {
  if (m.paused_at) return { label: 'Sharing paused', tone: 'gray' as const }
  if (!m.location) return { label: 'No location yet', tone: 'gray' as const }
  const at = m.place_ids
    .map((id) => places.find((p) => p.id === id)?.name)
    .filter(Boolean)
    .join(', ')
  const when = timeAgo(m.location.at, now)
  if (m.stale) return { label: `Not reporting · ${when}`, tone: 'amber' as const }
  if (m.trip_since) {
    const kmh = m.location.speed != null ? ` · ${Math.round(m.location.speed * 3.6)} km/h` : ''
    return { label: `On a trip${kmh}`, tone: 'green' as const }
  }
  return { label: `${at ? `At ${at}` : 'Away'} · ${when}`, tone: 'green' as const }
}

const COLORS = ['#b45309', '#0f766e', '#7c3aed', '#be123c', '#1d4ed8', '#4d7c0f', '#c2410c', '#0e7490']
export const colorFor = (id: string) => COLORS[[...id].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length]
export const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .map((w) => w[0])
    .slice(0, 2)
    .join('')
    .toUpperCase()

export function distanceM(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const rad = Math.PI / 180
  const h =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2
  return 2 * 6371008.8 * Math.asin(Math.sqrt(h))
}

export const km = (m: number) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`)

export const modeLabel: Record<TripMode, string> = { walk: 'Walk', bike: 'Ride', drive: 'Drive' }

export function durationText(ms: number) {
  const min = Math.max(1, Math.round(ms / 60_000))
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`
}

/** "Home → School". An unnamed end of a trip is just "Away"; a trip in progress has no end yet. */
export const tripRoute = (t: Trip) =>
  `${t.start_place ?? 'Away'} → ${t.status === 'active' ? '…' : (t.end_place ?? 'Away')}`
