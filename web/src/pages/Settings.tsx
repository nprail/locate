import { PauseCircle, PlayCircle, SignOut } from '@phosphor-icons/react'
import { useEffect, useState, type FormEvent } from 'react'
import { api, resizeAvatar, type Device, type Settings as HouseholdSettings, type Units } from '../api'
import { Avatar, Button, Card, ErrorText, Field, PageTitle, Select, useAction } from '../components/ui'
import { useLive, useSession } from '../store'
import { timeAgo } from '../util'

/** My account (profile, password, pause sharing, devices) plus household settings for admins. */
export default function Settings() {
  const { user, signOut } = useSession()
  const { me, settings, reload } = useLive()
  const [devices, setDevices] = useState<Device[]>([])
  const loadDevices = () => api<Device[]>('GET', '/v1/devices').then(setDevices)
  useEffect(() => {
    loadDevices()
  }, [])

  const profile = useAction()
  const pw = useAction()
  const pause = useAction()
  const photo = useAction()
  const house = useAction()
  const [saved, setSaved] = useState('')
  const flash = (msg: string) => {
    setSaved(msg)
    setTimeout(() => setSaved(''), 2500)
  }
  const data = (e: FormEvent<HTMLFormElement>) =>
    Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>

  const saveProfile = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    profile.run(async () => {
      await api('PATCH', '/v1/me', { name: data(e).name })
      reload()
      flash('Name saved')
    })
  }
  const changePassword = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = e.currentTarget
    pw.run(async () => {
      await api('PATCH', '/v1/me', data(e))
      form.reset()
      flash('Password changed')
    })
  }
  const saveHousehold = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const d = data(e)
    house.run(async () => {
      await api<HouseholdSettings>('PATCH', '/v1/settings', {
        name: d.name,
        retention_days: +d.retention_days,
        trip_retention_days: d.trip_retention_days ? +d.trip_retention_days : null,
        stale_minutes: +d.stale_minutes,
        units: d.units as Units,
      })
      reload()
      flash('Household settings saved')
    })
  }
  const choosePhoto = (file?: File) =>
    file &&
    photo.run(async () => {
      await api('PUT', '/v1/me/avatar', await resizeAvatar(file))
      reload()
    })
  const removePhoto = () =>
    photo.run(async () => {
      await api('DELETE', '/v1/me/avatar')
      reload()
    })
  const setPaused = (paused: boolean) => pause.run(() => api('PUT', '/v1/me/sharing', { paused }))
  const revoke = (d: Device) =>
    confirm(`Sign out "${d.name}"?`) &&
    api('DELETE', `/v1/devices/${d.id}`).then(() => (d.current ? signOut() : loadDevices()))

  return (
    <div className="mx-auto max-w-2xl space-y-4 p-4">
      <PageTitle
        action={
          <Button variant="secondary" onClick={() => api('POST', '/v1/auth/logout').finally(signOut)}>
            <SignOut size={18} /> Sign out
          </Button>
        }
      >
        Settings
      </PageTitle>
      {saved && <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{saved}</p>}

      <Card className="space-y-3">
        <h2 className="font-medium">Location sharing</h2>
        <p className="text-sm text-stone-600">
          {me?.paused_at
            ? "Your phone isn't sharing your location. Everyone can see that sharing is paused."
            : 'Your phone shares your location with the household.'}{' '}
          The web app never shares a location itself.
        </p>
        <ErrorText>{pause.error}</ErrorText>
        <Button
          variant={me?.paused_at ? 'primary' : 'secondary'}
          disabled={pause.busy}
          onClick={() => setPaused(!me?.paused_at)}
        >
          {me?.paused_at ? <PlayCircle size={18} /> : <PauseCircle size={18} />}
          {me?.paused_at ? 'Resume sharing' : 'Pause sharing'}
        </Button>
        {user?.role === 'child' && !me?.paused_at && (
          <p className="text-xs text-stone-500">Admins are notified when you pause.</p>
        )}
      </Card>

      <Card>
        <form onSubmit={saveProfile} className="space-y-3">
          <h2 className="font-medium">Profile</h2>
          {user && (
            <div className="flex items-center gap-3">
              <Avatar id={user.id} name={user.name} at={me?.avatar_at} size={56} />
              <label className="cursor-pointer rounded-lg border border-stone-300 px-3 py-1.5 text-sm font-medium hover:bg-stone-50">
                {me?.avatar_at ? 'Change photo' : 'Add photo'}
                <input
                  type="file"
                  accept="image/*"
                  hidden
                  disabled={photo.busy}
                  onChange={(e) => (choosePhoto(e.target.files?.[0]), (e.target.value = ''))}
                />
              </label>
              {me?.avatar_at && (
                <button
                  type="button"
                  onClick={removePhoto}
                  disabled={photo.busy}
                  className="text-sm text-stone-500 hover:text-stone-800"
                >
                  Remove
                </button>
              )}
            </div>
          )}
          <ErrorText>{photo.error}</ErrorText>
          <Field label="Name" name="name" defaultValue={user?.name} key={user?.name} required />
          <ErrorText>{profile.error}</ErrorText>
          <Button disabled={profile.busy}>Save</Button>
        </form>
      </Card>

      <Card>
        <form onSubmit={changePassword} className="space-y-3">
          <h2 className="font-medium">Change password</h2>
          <Field
            label="Current password"
            name="current_password"
            type="password"
            required
            autoComplete="current-password"
          />
          <Field
            label="New password"
            name="new_password"
            type="password"
            required
            minLength={8}
            autoComplete="new-password"
          />
          <ErrorText>{pw.error}</ErrorText>
          <Button disabled={pw.busy}>Change password</Button>
        </form>
      </Card>

      <Card className="space-y-2">
        <h2 className="font-medium">Your devices</h2>
        {devices.map((d) => (
          <div key={d.id} className="flex items-center justify-between gap-2 text-sm">
            <span>
              {d.name}{' '}
              <span className="text-stone-500">
                · {d.platform}
                {d.current && ' · this device'} · seen {timeAgo(d.last_seen)}
              </span>
            </span>
            <Button variant="ghost" onClick={() => revoke(d)}>
              Sign out
            </Button>
          </div>
        ))}
      </Card>

      {user?.role === 'admin' && settings && (
        <Card>
          <form onSubmit={saveHousehold} className="space-y-3" key={JSON.stringify(settings)}>
            <h2 className="font-medium">Household</h2>
            <Field label="Household name" name="name" defaultValue={settings.name} required />
            <label className="block text-sm">
              <span className="mb-1 block font-medium text-stone-700">Units</span>
              <Select name="units" defaultValue={settings.units} className="w-full">
                <option value="metric">Metric (km, m, km/h)</option>
                <option value="imperial">Imperial (mi, ft, mph)</option>
              </Select>
              <span className="mt-1 block text-xs text-stone-500">
                Distances and speeds are shown this way for everyone, in the apps and on the web.
              </span>
            </label>
            <Field
              label="Keep history for (days)"
              name="retention_days"
              type="number"
              min={1}
              max={3650}
              defaultValue={settings.retention_days}
              required
              hint="Older positions and events are deleted automatically."
            />
            <Field
              label="Keep trips for (days)"
              name="trip_retention_days"
              type="number"
              min={1}
              max={3650}
              defaultValue={settings.trip_retention_days ?? ''}
              placeholder="Forever"
              hint="Leave empty to keep trips forever. They are small, and kept after the positions behind them are deleted."
            />
            <Field
              label="Alert when silent for (minutes)"
              name="stale_minutes"
              type="number"
              min={5}
              max={1440}
              defaultValue={settings.stale_minutes}
              required
              hint="Everyone is alerted once when someone stops reporting this long."
            />
            <ErrorText>{house.error}</ErrorText>
            <Button disabled={house.busy}>Save household</Button>
          </form>
        </Card>
      )}
    </div>
  )
}
