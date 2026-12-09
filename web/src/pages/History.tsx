import { useEffect, useMemo, useState } from 'react'
import { api, type EventItem, type Track } from '../api'
import MapView from '../components/MapView'
import { PageTitle } from '../components/ui'
import { useLive, useSession } from '../store'
import { clock, describeEvent, distanceM, km } from '../util'

const localDate = (d = new Date()) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10)

/** Trail view: pick a person and a day, scrub through their positions. */
export default function History() {
  const { user } = useSession()
  const { members, places } = useLive()
  const [memberId, setMemberId] = useState(user!.id)
  const [date, setDate] = useState(localDate())
  const [track, setTrack] = useState<Track[]>([])
  const [events, setEvents] = useState<EventItem[]>([])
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
    ])
      .then(([t, e]) => {
        setTrack(t)
        setIdx(Math.max(0, t.length - 1))
        setEvents(e.filter((x) => +new Date(x.ts) >= +from && +new Date(x.ts) < +to))
      })
      .finally(() => setLoading(false))
  }, [memberId, date])

  const trail = useMemo(() => track.map((p) => [p.lon, p.lat] as [number, number]), [track])
  const distance = useMemo(() => track.reduce((sum, p, i) => (i ? sum + distanceM(track[i - 1], p) : 0), 0), [track])
  const cur = track[idx]
  const name = members.find((m) => m.id === memberId)?.name ?? ''

  return (
    <div className="flex h-full flex-col md:flex-row">
      <div className="space-y-3 overflow-y-auto border-stone-200 bg-white p-4 md:w-80 md:border-r">
        <PageTitle>History</PageTitle>
        <div className="grid grid-cols-2 gap-2">
          <select
            value={memberId}
            onChange={(e) => setMemberId(e.target.value)}
            className="rounded-lg border border-stone-300 bg-white px-2 py-2 text-sm"
          >
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
          <input
            type="date"
            value={date}
            max={localDate()}
            onChange={(e) => e.target.value && setDate(e.target.value)}
            className="rounded-lg border border-stone-300 px-2 py-2 text-sm"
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
                {cur.speed != null && `${(cur.speed * 3.6).toFixed(0)} km/h · `}
                {cur.battery != null && `${Math.round(cur.battery * 100)}% battery · `}±{Math.round(cur.accuracy ?? 0)}{' '}
                m
              </div>
            </div>
            <p className="text-xs text-stone-500">
              {track.length} points · {km(distance)} travelled · {clock(track[0].ts)}–
              {clock(track[track.length - 1].ts)}
            </p>
          </>
        )}

        {events.length > 0 && (
          <div>
            <h2 className="mb-1 text-xs font-semibold uppercase tracking-wide text-stone-500">Events</h2>
            <ul className="space-y-1 text-sm">
              {[...events].reverse().map((e) => (
                <li key={e.id} className="flex justify-between gap-2">
                  <span>{describeEvent(e, name)}</span>
                  <time className="shrink-0 text-xs text-stone-500">{clock(e.ts)}</time>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      <div className="min-h-0 flex-1">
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
