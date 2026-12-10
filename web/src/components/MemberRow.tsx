import type { Member, Place } from '../api'
import { useUnits } from '../store'
import { statusOf } from '../util'
import { Avatar, BatteryText } from './ui'

const dot = { green: 'bg-emerald-500', amber: 'bg-amber-500', gray: 'bg-stone-400' }

/** One member: avatar, status line, battery. Used on the map and the People page. */
export default function MemberRow({
  m,
  places,
  now,
  selected,
  onClick,
}: {
  m: Member
  places: Place[]
  now: number
  selected?: boolean
  onClick?: () => void
}) {
  const s = statusOf(m, places, now, useUnits())
  return (
    <button
      onClick={onClick}
      disabled={!onClick}
      className={`flex w-full items-center gap-3 rounded-xl p-2.5 text-left ${selected ? 'bg-hearth-100' : onClick ? 'hover:bg-stone-100' : ''}`}
    >
      <Avatar id={m.id} name={m.name} at={m.avatar_at} />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{m.name}</span>
        <span className="flex items-center gap-1.5 text-xs text-stone-600">
          <span className={`size-1.5 shrink-0 rounded-full ${dot[s.tone]}`} />
          <span className="truncate">{s.label}</span>
        </span>
        {m.location_permission && m.location_permission !== 'always' && (
          <span className="block text-xs text-red-600">
            Location permission: {m.location_permission.replace(/_/g, ' ')}
          </span>
        )}
      </span>
      <span className="text-xs">
        <BatteryText level={m.location?.battery} />
      </span>
    </button>
  )
}
