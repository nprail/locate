import { PencilSimple, Plus } from '@phosphor-icons/react'
import { useState } from 'react'
import { api, type Place } from '../api'
import MapView from '../components/MapView'
import { Button, ErrorText, Field, useAction } from '../components/ui'
import { useLive, useSession, useUnits } from '../store'
import { formatLength, radiusSlider } from '../util'

type Draft = { id?: string; name: string; lat: number | null; lon: number | null; radius_m: number }
const blank: Draft = { name: '', lat: null, lon: null, radius_m: 150 }

/** Everyone can see places; admins add, move (click the map), resize, and delete them. */
export default function Places() {
  const { user } = useSession()
  const { places, reload } = useLive()
  const units = useUnits()
  const slider = radiusSlider(units)
  const isAdmin = user?.role === 'admin'
  const [draft, setDraft] = useState<Draft | null>(null)
  const { busy, error, run } = useAction()

  const save = () =>
    run(async () => {
      const { id, ...body } = draft!
      await (id ? api('PATCH', `/v1/places/${id}`, body) : api('POST', '/v1/places', body))
      setDraft(null)
      reload()
    })
  const remove = (p: Place) =>
    confirm(`Delete "${p.name}"?`) &&
    run(async () => {
      await api('DELETE', `/v1/places/${p.id}`)
      setDraft(null)
      reload()
    })
  const useMyLocation = () =>
    navigator.geolocation.getCurrentPosition((p) =>
      setDraft((d) => d && { ...d, lat: p.coords.latitude, lon: p.coords.longitude }),
    )

  const shown = draft?.id ? places.filter((p) => p.id !== draft.id) : places // hide the original while editing it
  const ready = draft && draft.lat != null && draft.lon != null && draft.name.trim()

  return (
    <div className="flex h-full flex-col md:flex-row">
      <div className="max-h-[45%] space-y-3 overflow-y-auto border-stone-200 bg-white p-4 md:max-h-none md:w-80 md:border-r">
        <div className="flex items-center justify-between">
          <h1 className="text-xl font-semibold">Places</h1>
          {isAdmin && !draft && (
            <Button onClick={() => setDraft(blank)}>
              <Plus size={18} weight="bold" /> Add place
            </Button>
          )}
        </div>

        {draft ? (
          <div className="space-y-3">
            <Field
              label="Name"
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              placeholder="Home, School, Church…"
              autoFocus
            />
            <label className="block text-sm">
              <span className="mb-1 block font-medium text-stone-700">
                Radius: {formatLength(draft.radius_m, units)}
              </span>
              <input
                type="range"
                min={slider.min}
                max={slider.max}
                step={slider.step}
                value={slider.fromM(draft.radius_m)}
                onChange={(e) => setDraft({ ...draft, radius_m: slider.toM(+e.target.value) })}
                className="w-full accent-hearth-700"
              />
            </label>
            <p className="text-sm text-stone-600">
              {draft.lat == null ? 'Tap the map to place it.' : 'Tap the map to move it.'}
            </p>
            <Button variant="secondary" onClick={useMyLocation} className="w-full">
              Use my current location
            </Button>
            <ErrorText>{error}</ErrorText>
            <div className="flex gap-2">
              <Button onClick={save} disabled={!ready || busy} className="flex-1">
                Save
              </Button>
              <Button variant="ghost" onClick={() => setDraft(null)}>
                Cancel
              </Button>
              {draft.id && (
                <Button variant="danger" onClick={() => remove(places.find((p) => p.id === draft.id)!)}>
                  Delete
                </Button>
              )}
            </div>
          </div>
        ) : (
          <>
            {!isAdmin && (
              <p className="rounded-xl bg-stone-100 p-3 text-sm text-stone-600">Only admins can add or edit places.</p>
            )}
            <ul className="space-y-1">
              {places.map((p) => (
                <li key={p.id} className="flex items-center justify-between rounded-xl p-2.5 hover:bg-stone-100">
                  <span>
                    <span className="block font-medium">{p.name}</span>
                    <span className="text-xs text-stone-500">{formatLength(p.radius_m, units)} radius</span>
                  </span>
                  {isAdmin && (
                    <Button variant="ghost" onClick={() => setDraft(p)}>
                      <PencilSimple size={18} /> Edit
                    </Button>
                  )}
                </li>
              ))}
              {!places.length && (
                <li className="text-sm text-stone-500">
                  {isAdmin
                    ? 'Add Home, School, and other places to get arrive/leave alerts.'
                    : 'No places yet. An admin can add them.'}
                </li>
              )}
            </ul>
          </>
        )}
      </div>
      <div className="min-h-0 flex-1">
        <MapView
          places={shown}
          draft={
            draft && draft.lat != null && draft.lon != null
              ? { lat: draft.lat, lon: draft.lon, radius_m: draft.radius_m }
              : null
          }
          onMapClick={draft ? (lat, lon) => setDraft({ ...draft, lat, lon }) : undefined}
        />
      </div>
    </div>
  )
}
