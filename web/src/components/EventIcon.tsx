import {
  MapPinArea,
  PauseCircle,
  PlayCircle,
  Prohibit,
  SignOut,
  WifiSlash,
  type Icon as PhosphorIcon,
} from '@phosphor-icons/react'

const kinds: Record<string, { icon: PhosphorIcon; tone: string }> = {
  arrive: { icon: MapPinArea, tone: 'bg-emerald-100 text-emerald-700' },
  leave: { icon: SignOut, tone: 'bg-stone-100 text-stone-600' },
  paused: { icon: PauseCircle, tone: 'bg-amber-100 text-amber-700' },
  resumed: { icon: PlayCircle, tone: 'bg-emerald-100 text-emerald-700' },
  stale: { icon: WifiSlash, tone: 'bg-amber-100 text-amber-700' },
  permission_revoked: { icon: Prohibit, tone: 'bg-red-100 text-red-700' },
}

/** A timeline event's icon, in a tinted circle. */
export default function EventIcon({ type, size = 36 }: { type: string; size?: number }) {
  const { icon: Icon, tone } = kinds[type] ?? kinds.leave
  return (
    <span className={`grid shrink-0 place-items-center rounded-full ${tone}`} style={{ width: size, height: size }}>
      <Icon size={size * 0.55} weight="duotone" />
    </span>
  )
}
