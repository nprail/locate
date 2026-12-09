import { Card, PageTitle } from '../components/ui'
import { useLive } from '../store'
import { describeEvent } from '../util'

const icon: Record<string, string> = {
  arrive: '📍',
  leave: '🚶',
  paused: '⏸️',
  resumed: '▶️',
  stale: '📡',
  permission_revoked: '🚫',
}

/** Timeline of arrivals, departures, and sharing alerts. */
export default function Activity() {
  const { events, members } = useLive()
  const name = (id: string) => members.find((m) => m.id === id)?.name ?? 'Someone'
  const day = (iso: string) => new Date(iso).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' })

  let lastDay = ''
  return (
    <div className="mx-auto max-w-2xl p-4">
      <PageTitle>Activity</PageTitle>
      {!events.length && (
        <Card className="text-center text-sm text-stone-500">
          Nothing yet. Arrivals and departures will show up here.
        </Card>
      )}
      <div className="space-y-1">
        {events.map((e) => {
          const d = day(e.ts)
          const header = d !== lastDay && ((lastDay = d), true)
          return (
            <div key={e.id}>
              {header && (
                <h2 className="mb-1 mt-4 text-xs font-semibold uppercase tracking-wide text-stone-500">{d}</h2>
              )}
              <Card className="flex items-center gap-3 py-3">
                <span className="text-xl">{icon[e.type] ?? '•'}</span>
                <span className="flex-1 text-sm">{describeEvent(e, name(e.user_id))}</span>
                <time className="text-xs text-stone-500">
                  {new Date(e.ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                </time>
              </Card>
            </div>
          )
        })}
      </div>
    </div>
  )
}
