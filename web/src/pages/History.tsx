import { useEffect, useMemo, useState } from 'react'
import { api, type EventItem, type Track, type Trip, type TripDetail, type TripMode } from '../api'
import MapView from '../components/MapView'
import { Bicycle, Car, PersonSimpleWalk } from '@phosphor-icons/react'
import EventIcon from '../components/EventIcon'
import { DateInput, PageTitle, Select } from '../components/ui'
import { useLive, useSession, useUnits } from '../store'
import {
  clock,
  describeEvent,
  distanceM,
  durationText,
  formatDistance,
  formatLength,
  formatSpeed,
  modeLabel,
  tripRoute,
} from '../util'

const localDate = (d = new Date()) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10)

const TripIcon = ({ mode }: { mode: TripMode }) => {
  const Icon = { walk: PersonSimpleWalk, bike: Bicycle, drive: Car }[mode]
  return <Icon size={18} className="shrink-0 text-stone-500" aria-label={modeLabel[mode]} />
}

/** Trail view: pick a person and a day, scrub through their positions. */
export default function History() {
  const { user } = useSession()
  const { members, places } = useLive()
  const units = useUnits()
  const [memberId, setMemberId] = useState(user!.id)
  const [date, setDate] = useState(localDate())
  const [track, setTrack] = useState<Track[]>([])
  const [events, setEvents] = useState<EventItem[]>([])
  const [trips, setTrips] = useState<Trip[]>([])
  const [tripId, setTripId] = useState<string | null>(null)
  const [tripPath, setTripPath] = useState<[number, number][]>([])
  const [idx, setIdx] = useState(0)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    const from = new Date(`${date}T00:00:00`) // local midnight
    const to = new Date(from.getTime() + 86400_000)
    setLoading(true)
    Promise.all([
      api<Track[]>(
        'GET',
        `/v1/members/${memberId}/history?from=${from.toISOString()}&to=${to.toISOString()}&limit=20000`,
      ),
      api<EventItem[]>('GET', `/v1/events?user_id=${memberId}&limit=200`),
      api<Trip[]>('GET', `/v1/trips?user_id=${memberId}&before=${to.toISOString()}&limit=100`),
    ])
      .then(([t, e, tr]) => {
        setTrips(tr.filter((x) => +new Date(x.started_at) >= +from).reverse())
        setTripId(null)
        setTrack(t)
        setIdx(Math.max(0, t.length - 1))
        setEvents(e.filter((x) => +new Date(x.ts) >= +from && +new Date(x.ts) < +to))
      })
      .finally(() => setLoading(false))
  }, [memberId, date])

  // Picking a trip draws just that trip's path (stored with the trip, so it works after raw positions are pruned).
  useEffect(() => {
    if (!tripId) return setTripPath([])
    api<TripDetail>('GET', `/v1/trips/${tripId}`).then((t) => setTripPath(t.path.map(([lat, lon]) => [lon, lat])))
  }, [tripId])
  const dayTrail = useMemo(() => track.map((p) => [p.lon, p.lat] as [number, number]), [track])
  const trail = tripId && tripPath.length ? tripPath : dayTrail
  const distance = useMemo(() => track.reduce((sum, p, i) => (i ? sum + distanceM(track[i - 1], p) : 0), 0), [track])
  const cur = track[idx]
  const name = members.find((m) => m.id === memberId)?.name ?? ''

  return (
    <div className="flex h-full flex-col md:flex-row">
      <div className="max-h-[55%] shrink-0 space-y-3 overflow-y-auto border-stone-200 bg-white p-4 md:max-h-none md:w-80 md:border-r">
        <PageTitle>History</PageTitle>
        <div className="grid grid-cols-2 gap-2">
          <Select value={memberId} onChange={(e) => setMemberId(e.target.value)} variant="sm">
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </Select>
          <DateInput
            value={date}
            max={localDate()}
            onChange={(e) => e.target.value && setDate(e.target.value)}
            variant="sm"
          />
        </div>

        {loading ? (
          <p className="text-sm text-stone-500">Loading…</p>
        ) : !track.length ? (
          <p className="text-sm text-stone-500">No positions for {name} on this day.</p>
        ) : (
          <>
            <input
              type="range"
              min={0}
              max={track.length - 1}
              value={idx}
              onChange={(e) => setIdx(+e.target.value)}
              className="w-full accent-hearth-700"
            />
            <div className="rounded-xl bg-stone-50 p-3 text-sm">
              <div className="font-medium">{clock(cur.ts)}</div>
              <div className="text-xs text-stone-600">
                {cur.speed != null && `${formatSpeed(cur.speed, units)} · `}
                {cur.battery != null && `${Math.round(cur.battery * 100)}% battery · `}±
                {formatLength(cur.accuracy ?? 0, units)}
              </div>
            </div>
            <p className="text-xs text-stone-500">
              {track.length} points · {formatDistance(distance, units)} travelled · {clock(track[0].ts)}–
              {clock(track[track.length - 1].ts)}
            </p>
          </>
        )}

        {trips.length > 0 && (
          <div>
            <h2 className="mb-1 text-xs font-semibold uppercase tracking-wide text-stone-500">Trips</h2>
            <ul className="space-y-1">
              {trips.map((t) => (
                <li key={t.id}>
                  <button
                    onClick={() => setTripId(tripId === t.id ? null : t.id)}
                    className={`w-full rounded-lg p-2 text-left text-sm ${tripId === t.id ? 'bg-hearth-100' : 'hover:bg-stone-100'}`}
                  >
                    <span className="flex justify-between gap-2">
                      <span className="flex items-center gap-1.5 font-medium">
                        {t.mode && <TripIcon mode={t.mode} />}
                        {tripRoute(t)}
                      </span>
                      <span className="shrink-0">{formatDistance(t.distance_m, units)}</span>
                    </span>
                    <span className="block text-xs text-stone-600">
                      {t.mode ? `${modeLabel[t.mode]} · ` : 'In progress · '}
                      {clock(t.started_at)}–{t.ended_at ? clock(t.ended_at) : 'now'}
                      {t.ended_at && ` · ${durationText(+new Date(t.ended_at) - +new Date(t.started_at))}`}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        {events.length > 0 && (
          <div>
            <h2 className="mb-1 text-xs font-semibold uppercase tracking-wide text-stone-500">Events</h2>
            <ul className="space-y-2 text-sm">
              {[...events].reverse().map((e) => (
                <li key={e.id} className="flex items-center gap-2.5">
                  <EventIcon type={e.type} size={28} />
                  <span className="min-w-0 flex-1">{describeEvent(e, name)}</span>
                  <time className="shrink-0 text-xs tabular-nums text-stone-500">{clock(e.ts)}</time>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      <div className="min-h-[40%] flex-1 md:min-h-0">
        <MapView
          key={`${memberId}${date}${track.length}`}
          places={places}
          trail={trail}
          cursor={cur ? [cur.lon, cur.lat] : null}
        />
      </div>
    </div>
  )
}
