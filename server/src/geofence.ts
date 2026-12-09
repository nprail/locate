/** Geofence math. Pure functions, no I/O: easy to test. */

export const MAX_ACCURACY_M = 100 // fixes worse than this never trigger a transition
const MIN_MARGIN_M = 25

export interface Point {
  lat: number
  lon: number
}

/** Great-circle distance in metres. */
export function haversineM(a: Point, b: Point): number {
  const R = 6371008.8
  const rad = Math.PI / 180
  const dLat = (b.lat - a.lat) * rad
  const dLon = (b.lon - a.lon) * rad
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

/**
 * Hysteresis: a user enters once the fix is inside the radius, but only leaves once it is
 * clearly outside (radius + a margin equal to the fix accuracy, clamped to 25..100 m).
 * That stops a user standing near the edge from flapping arrive/leave.
 * Returns the new inside-state (unchanged when the fix is too inaccurate to trust).
 */
export function nextInside(wasInside: boolean, distanceM: number, radiusM: number, accuracyM: number | null): boolean {
  const accuracy = accuracyM ?? 0
  if (accuracy > MAX_ACCURACY_M) return wasInside
  if (!wasInside) return distanceM <= radiusM
  const margin = Math.max(MIN_MARGIN_M, accuracy)
  return distanceM <= radiusM + margin
}
