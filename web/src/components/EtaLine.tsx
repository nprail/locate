import { useEffect, useState } from 'react'
import { api, type Eta, type Member } from '../api'
import { useLive, useUnits } from '../store'
import { formatDistance, formatMinutes } from '../util'

/** "~12 min drive · 8.4 km" from you to a member. The `~` marks a straight-line estimate rather than a real route. */
export default function EtaLine({ m }: { m: Member }) {
  const { me } = useLive()
  const units = useUnits()
  const [eta, setEta] = useState<Eta | null>(null)
  const there = m.location?.at
  const here = me?.location?.at
  useEffect(() => {
    setEta(null)
    if (!me || me.id === m.id || !there || !here) return
    let live = true
    api<Eta>('GET', `/v1/members/${m.id}/eta`)
      .then((e) => live && setEta(e))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [me?.id, m.id, there, here])
  if (!eta) return null
  return (
    <span className="block px-2.5 pb-2 text-xs text-stone-600">
      {eta.method === 'estimate' && '~'}
      {formatMinutes(eta.minutes)} drive · {formatDistance(eta.distance_m, units)}
    </span>
  )
}
