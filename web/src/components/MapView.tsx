import * as maplibregl from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import { useEffect, useRef } from 'react'
import { cachedAvatar, loadAvatar, type Member, type Place } from '../api'
import { MotionTracker } from '../motion'
import { useSession } from '../store'
import { colorFor, initials } from '../util'

interface Props {
  members?: Member[]
  places?: Place[]
  selectedId?: string | null
  onSelect?: (id: string) => void
  /** Polyline to draw (history), as [lon, lat] pairs. */
  trail?: [number, number][]
  /** A single point to highlight on the trail. */
  cursor?: [number, number] | null
  /** Draft place being edited, drawn on top. */
  draft?: { lat: number; lon: number; radius_m: number } | null
  onMapClick?: (lat: number, lon: number) => void
  /** Fit the view to everything once data arrives (default true). */
  fit?: boolean
}

/** A closed polygon approximating a circle of `r` metres. */
function circle(lat: number, lon: number, r: number): GeoJSON.Feature<GeoJSON.Polygon> {
  const pts: [number, number][] = []
  for (let i = 0; i <= 64; i++) {
    const a = (i / 64) * 2 * Math.PI
    pts.push([lon + (r * Math.sin(a)) / (111320 * Math.cos((lat * Math.PI) / 180)), lat + (r * Math.cos(a)) / 110540])
  }
  return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [pts] } }
}

const fc = (features: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({ type: 'FeatureCollection', features })

/**
 * One MapLibre map used by every page. Members and place labels are HTML markers (no font
 * glyph server needed); place circles, the trail and the draft are GeoJSON layers.
 */

// MapLibre finds its worker next to its own file, which a bundler moves; tell it where Vite put the worker.
maplibregl.setWorkerUrl(workerUrl)

export default function MapView(props: Props) {
  const { members = [], places = [], selectedId, onSelect, trail, cursor, draft, onMapClick, fit = true } = props
  const membersProp = props.members
  const { config } = useSession()
  const el = useRef<HTMLDivElement>(null)
  const map = useRef<maplibregl.Map | null>(null)
  const loaded = useRef(false)
  const onLoad = useRef<(() => void) | null>(null) // the latest sync, run once the style has loaded
  const markers = useRef(new Map<string, maplibregl.Marker>())
  const labels = useRef(new Map<string, maplibregl.Marker>())
  const cursorMarker = useRef<maplibregl.Marker | null>(null)
  const tracker = useRef(new MotionTracker()) // where each member marker is drawn between fixes
  const raf = useRef(0)
  const fitted = useRef(false)
  const clickRef = useRef(onMapClick)
  clickRef.current = onMapClick
  const selectRef = useRef(onSelect)
  selectRef.current = onSelect

  /** Move the member markers to where the tracker says they are now, and keep going while any is still moving. */
  const animate = () => {
    cancelAnimationFrame(raf.current)
    const frame = () => {
      const now = Date.now()
      let active = false
      for (const [id, mk] of markers.current) {
        const p = tracker.current.position(id, now)
        if (!p) continue
        mk.setLngLat([p.pos.lon, p.pos.lat])
        active ||= p.active
      }
      if (active) raf.current = requestAnimationFrame(frame)
    }
    frame()
  }

  // Create the map once.
  useEffect(() => {
    if (!el.current || !config) return
    const m = new maplibregl.Map({
      container: el.current,
      style: config.map_style_url,
      center: [-98, 39],
      zoom: 3,
      attributionControl: { compact: true },
    })
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right')
    m.on('load', () => {
      for (const id of ['places', 'trail', 'draft']) m.addSource(id, { type: 'geojson', data: fc([]) })
      m.addLayer({
        id: 'places-fill',
        type: 'fill',
        source: 'places',
        paint: { 'fill-color': '#2a7f79', 'fill-opacity': 0.14 },
      })
      m.addLayer({
        id: 'places-line',
        type: 'line',
        source: 'places',
        paint: { 'line-color': '#1f5f5b', 'line-width': 1.5 },
      })
      m.addLayer({
        id: 'trail',
        type: 'line',
        source: 'trail',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#2563eb', 'line-width': 4, 'line-opacity': 0.8 },
      })
      m.addLayer({
        id: 'draft-fill',
        type: 'fill',
        source: 'draft',
        paint: { 'fill-color': '#2563eb', 'fill-opacity': 0.15 },
      })
      m.addLayer({
        id: 'draft-line',
        type: 'line',
        source: 'draft',
        paint: { 'line-color': '#2563eb', 'line-width': 2, 'line-dasharray': [2, 2] },
      })
      loaded.current = true
      onLoad.current?.()
    })
    m.on('click', (e) => clickRef.current?.(e.lngLat.lat, e.lngLat.lng))
    map.current = m
    return () => {
      cancelAnimationFrame(raf.current)
      loaded.current = false
      fitted.current = false
      markers.current.clear()
      labels.current.clear()
      m.remove()
    }
  }, [config])

  // Keep everything in sync with props. Runs on every change; cheap at household scale.
  useEffect(() => {
    const m = map.current
    if (!m) return
    const sync = () => {
      if (loaded.current) {
        ;(m.getSource('places') as maplibregl.GeoJSONSource).setData(
          fc(places.map((p) => circle(p.lat, p.lon, p.radius_m))),
        )
        ;(m.getSource('trail') as maplibregl.GeoJSONSource).setData(
          fc(
            trail && trail.length > 1
              ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: trail } }]
              : [],
          ),
        )
        ;(m.getSource('draft') as maplibregl.GeoJSONSource).setData(
          fc(draft ? [circle(draft.lat, draft.lon, draft.radius_m)] : []),
        )
      }

      // Place name labels.
      const seenPlaces = new Set(places.map((p) => p.id))
      for (const [id, mk] of labels.current) if (!seenPlaces.has(id)) (mk.remove(), labels.current.delete(id))
      for (const p of places) {
        let mk = labels.current.get(p.id)
        if (!mk) {
          const div = document.createElement('div')
          div.className =
            'pointer-events-none rounded bg-white/90 px-1.5 py-0.5 text-xs font-medium text-brand-800 shadow'
          mk = new maplibregl.Marker({ element: div, anchor: 'top', offset: [0, 14] })
            .setLngLat([p.lon, p.lat])
            .addTo(m)
          labels.current.set(p.id, mk)
        }
        mk.getElement().textContent = p.name
        mk.setLngLat([p.lon, p.lat])
      }

      // Member markers.
      const located = members.filter((x) => x.location)
      const seen = new Set(located.map((x) => x.id))
      for (const [id, mk] of markers.current) if (!seen.has(id)) (mk.remove(), markers.current.delete(id))
      tracker.current.keepOnly(seen)
      for (const mem of located) {
        let mk = markers.current.get(mem.id)
        if (!mk) {
          // MapLibre owns the outer element's transform; we style the button inside it.
          const wrap = document.createElement('div')
          const btn = document.createElement('button')
          btn.onclick = (ev) => (ev.stopPropagation(), selectRef.current?.(mem.id))
          wrap.append(btn)
          mk = new maplibregl.Marker({ element: wrap }).setLngLat([0, 0]).addTo(m)
          markers.current.set(mem.id, mk)
        }
        const div = mk.getElement().firstElementChild as HTMLElement
        const ring = mem.paused_at ? '#a8a29e' : mem.stale ? '#f59e0b' : '#10b981'
        div.className =
          'grid size-10 place-items-center rounded-full text-sm font-semibold text-white shadow-lg transition-transform'
        const photo = cachedAvatar(mem.id, mem.avatar_at)
        div.style.cssText = `background:${photo ? `center / cover url(${photo})` : colorFor(mem.id)};border:3px solid ${ring};opacity:${mem.paused_at || mem.stale ? 0.75 : 1};transform:${mem.id === selectedId ? 'scale(1.25)' : 'none'};z-index:${mem.id === selectedId ? 2 : 1}`
        div.textContent = photo ? '' : initials(mem.name)
        // Which photo this marker wants, so a load that finishes late can tell it has been superseded.
        const key = mem.avatar_at ? `${mem.id}|${mem.avatar_at}` : ''
        div.dataset.av = key
        if (mem.avatar_at && !photo) {
          loadAvatar(mem.id, mem.avatar_at).then((u) => {
            if (u && div.dataset.av === key)
              ((div.style.background = `center / cover url(${u})`), (div.textContent = ''))
          })
        }
        div.title = mem.name
        // Where the marker is drawn is the tracker's call (see motion.ts), not the raw fix.
        const l = mem.location!
        tracker.current.update(
          mem.id,
          { lat: l.lat, lon: l.lon, at: Date.parse(l.at), accuracy: l.accuracy, speed: l.speed, heading: l.heading },
          !!mem.paused_at,
          Date.now(),
        )
      }
      animate()

      // Frame everything the first time there is something to frame.
      if (fit && !fitted.current) {
        const pts: [number, number][] = [
          ...(trail ?? []),
          ...located.map((x) => [x.location!.lon, x.location!.lat] as [number, number]),
        ]
        // Pages that show members wait for them to load; place-only pages frame the places.
        if (!pts.length && !membersProp) pts.push(...places.map((p) => [p.lon, p.lat] as [number, number]))
        if (pts.length) {
          const b = new maplibregl.LngLatBounds(pts[0], pts[0])
          pts.forEach((p) => b.extend(p))
          m.fitBounds(b, { padding: 80, maxZoom: 16, duration: 0 })
          fitted.current = true
        }
      }

      cursorMarker.current?.remove()
      cursorMarker.current = null
      if (cursor) {
        const dot = document.createElement('div')
        dot.className = 'size-4 rounded-full border-2 border-white bg-blue-600 shadow'
        cursorMarker.current = new maplibregl.Marker({ element: dot }).setLngLat(cursor).addTo(m)
      }
    }
    sync() // markers don't need the style; the GeoJSON layers wait for "load" and re-sync then
    if (!loaded.current) onLoad.current = sync
  }, [members, places, selectedId, trail, cursor, draft, fit, config])

  // Fly to the selected member.
  useEffect(() => {
    const sel = members.find((x) => x.id === selectedId)?.location
    if (sel)
      map.current?.easeTo({ center: [sel.lon, sel.lat], zoom: Math.max(map.current.getZoom(), 15), duration: 600 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId])

  return <div ref={el} className="size-full" />
}
