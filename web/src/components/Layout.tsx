import { NavLink, Outlet } from 'react-router-dom'
import { useLive, useSession } from '../store'
import { Avatar } from './ui'

const icons: Record<string, string> = {
  map: 'M12 21s-7-6.2-7-11a7 7 0 1 1 14 0c0 4.800-7 11-7 11Zm0-8.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5Z',
  activity: 'M3 12h4l3-8 4 16 3-8h4',
  history: 'M3 12a9 9 0 1 0 3-6.700M3 4v5h5M12 7v5l3 2',
  places: 'M3 11l9-8 9 8M5 10v10h14V10',
  people: 'M16 11a3 3 0 1 0 0-6M8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm-6 9a6 6 0 0 1 12 0m2-6a6 6 0 0 1 6 6',
}
const nav = [
  { to: '/', label: 'Map', icon: 'map' },
  { to: '/activity', label: 'Activity', icon: 'activity' },
  { to: '/history', label: 'History', icon: 'history' },
  { to: '/places', label: 'Places', icon: 'places' },
  { to: '/people', label: 'People', icon: 'people' },
]

/** Responsive shell: sidebar on desktop, bottom tab bar on phones. */
export default function Layout() {
  const { user } = useSession()
  const { settings, connected, me } = useLive()
  return (
    <div className="flex h-full flex-col md:flex-row">
      <aside className="hidden w-56 shrink-0 flex-col border-r border-stone-200 bg-white p-3 md:flex">
        <div className="mb-4 flex items-center gap-2 px-2 pt-1 text-lg font-semibold text-hearth-800">
          <img src="/favicon.svg" className="size-6" alt="" />
          {settings?.name ?? 'Hearth'}
        </div>
        <nav className="flex flex-1 flex-col gap-1">
          {nav.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.to === '/'}
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium ${isActive ? 'bg-hearth-100 text-hearth-800' : 'text-stone-600 hover:bg-stone-100'}`
              }
            >
              <Icon name={n.icon} /> {n.label}
            </NavLink>
          ))}
        </nav>
        <NavLink to="/settings" className="flex items-center gap-2 rounded-lg p-2 hover:bg-stone-100">
          {user && <Avatar id={user.id} name={user.name} at={me?.avatar_at} size={32} />}
          <span className="min-w-0 flex-1 truncate text-sm font-medium">{user?.name}</span>
          <span
            title={connected ? 'Live' : 'Reconnecting…'}
            className={`size-2 rounded-full ${connected ? 'bg-emerald-500' : 'bg-amber-500'}`}
          />
        </NavLink>
      </aside>

      <header className="flex items-center justify-between border-b border-stone-200 bg-white px-4 py-2 md:hidden">
        <span className="font-semibold text-hearth-800">{settings?.name ?? 'Hearth'}</span>
        <NavLink to="/settings" className="flex items-center gap-2">
          <span
            title={connected ? 'Live' : 'Reconnecting…'}
            className={`size-2 rounded-full ${connected ? 'bg-emerald-500' : 'bg-amber-500'}`}
          />
          {user && <Avatar id={user.id} name={user.name} at={me?.avatar_at} size={28} />}
        </NavLink>
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto">
        <Outlet />
      </main>

      <nav className="grid grid-cols-5 border-t border-stone-200 bg-white pb-[env(safe-area-inset-bottom)] md:hidden">
        {nav.map((n) => (
          <NavLink
            key={n.to}
            to={n.to}
            end={n.to === '/'}
            className={({ isActive }) =>
              `flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium ${isActive ? 'text-hearth-700' : 'text-stone-500'}`
            }
          >
            <Icon name={n.icon} /> {n.label}
          </NavLink>
        ))}
      </nav>
    </div>
  )
}

const Icon = ({ name }: { name: string }) => (
  <svg
    viewBox="0 0 24 24"
    className="size-5"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d={icons[name]} />
  </svg>
)
