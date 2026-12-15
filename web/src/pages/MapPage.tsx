import { useState } from 'react'
import EtaLine from '../components/EtaLine'
import MapView from '../components/MapView'
import MemberRow from '../components/MemberRow'
import { useLive } from '../store'
import { useNow } from '../util'

/** Live map. Side panel on desktop; a strip of member cards over the map on phones. */
export default function MapPage() {
  const { members, places } = useLive()
  const [selected, setSelected] = useState<string | null>(null)
  const now = useNow()
  const rows = members.map((m) => (
    <div key={m.id}>
      <MemberRow m={m} places={places} now={now} selected={m.id === selected} onClick={() => setSelected(m.id)} />
      {m.id === selected && <EtaLine m={m} />}
    </div>
  ))
  return (
    <div className="relative flex h-full">
      <div className="hidden w-72 shrink-0 overflow-y-auto border-r border-stone-200 bg-white p-2 md:block">{rows}</div>
      <div className="relative min-w-0 flex-1">
        <MapView members={members} places={places} selectedId={selected} onSelect={setSelected} />
        <div className="absolute inset-x-0 bottom-0 flex gap-2 overflow-x-auto p-2 pb-8 [scrollbar-width:none] md:hidden">
          {members.map((m) => (
            <div key={m.id} className="w-60 shrink-0 rounded-2xl bg-white shadow-lg ring-1 ring-stone-200">
              <MemberRow
                m={m}
                places={places}
                now={now}
                selected={m.id === selected}
                onClick={() => setSelected(m.id)}
              />
              {m.id === selected && <EtaLine m={m} />}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
