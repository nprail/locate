import { useEffect, useState } from 'react'
import type { EventItem, Member, Trip, TripMode, Units } from './api'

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
export function statusOf(m: Member, places: { id: string; name: string }[], now: number, units: Units) {
  if (m.paused_at) return { label: 'Sharing paused', tone: 'gray' as const }
  if (!m.location) return { label: 'No location yet', tone: 'gray' as const }
  const at = m.place_ids
    .map((id) => places.find((p) => p.id === id)?.name)
    .filter(Boolean)
    .join(', ')
  const when = timeAgo(m.location.at, now)
  if (m.stale) return { label: `Not reporting · ${when}`, tone: 'amber' as const }
  if (m.trip_since) {
    const speed = m.location.speed != null ? ` · ${formatSpeed(m.location.speed, units)}` : ''
    return { label: `On a trip${speed}`, tone: 'green' as const }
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

// Everything is stored in metres and m/s; the household's unit setting only changes how it is shown.
const FOOT = 0.3048
const MILE = 1609.344

/** A trip or track length: "850 m" / "5.4 km", or "2,800 ft" / "3.4 mi". */
export function formatDistance(m: number, units: Units) {
  if (units === 'imperial') return m < MILE * 0.2 ? `${Math.round(m / FOOT)} ft` : `${(m / MILE).toFixed(1)} mi`
  return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`
}

/** A short length such as a place radius or GPS accuracy: "150 m" / "492 ft". */
export const formatLength = (m: number, units: Units) =>
  units === 'imperial' ? `${Math.round(m / FOOT)} ft` : `${Math.round(m)} m`

/** "54 km/h" / "34 mph", from metres per second. */
export const formatSpeed = (mps: number, units: Units) =>
  units === 'imperial' ? `${Math.round(mps * 2.236936)} mph` : `${Math.round(mps * 3.6)} km/h`

/** The place-radius slider, in the units people read it in; `toM` and `fromM` convert to and from stored metres. */
export const radiusSlider = (units: Units) =>
  units === 'imperial'
    ? {
        min: 100,
        max: 3300,
        step: 100,
        toM: (v: number) => Math.round(v * FOOT),
        fromM: (m: number) => Math.round(m / FOOT),
      }
    : { min: 25, max: 1000, step: 25, toM: (v: number) => v, fromM: (m: number) => m }

export const modeLabel: Record<TripMode, string> = { walk: 'Walk', bike: 'Ride', drive: 'Drive' }

export function durationText(ms: number) {
  const min = Math.max(1, Math.round(ms / 60_000))
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`
}

/** "Home → School". An unnamed end of a trip is just "Away"; a trip in progress has no end yet. */
export const tripRoute = (t: Trip) =>
  `${t.start_place ?? 'Away'} → ${t.status === 'active' ? '…' : (t.end_place ?? 'Away')}`

/** "12 min", "1 h 5 min". */
export function formatMinutes(min: number) {
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`
}
