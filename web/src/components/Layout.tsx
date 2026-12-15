import { ClockCounterClockwise, MapPinArea, MapTrifold, Pulse, UsersThree } from '@phosphor-icons/react'
import { NavLink, Outlet } from 'react-router-dom'
import { useLive, useSession } from '../store'
import { Avatar } from './ui'

const nav = [
  { to: '/', label: 'Map', icon: MapTrifold },
  { to: '/activity', label: 'Activity', icon: Pulse },
  { to: '/history', label: 'History', icon: ClockCounterClockwise },
  { to: '/places', label: 'Places', icon: MapPinArea },
  { to: '/people', label: 'People', icon: UsersThree },
]

/** Responsive shell: sidebar on desktop, bottom tab bar on phones. */
export default function Layout() {
  const { user } = useSession()
  const { settings, connected, me } = useLive()
  return (
    <div className="flex h-full flex-col md:flex-row">
      <aside className="hidden w-56 shrink-0 flex-col border-r border-stone-200 bg-white p-3 md:flex">
        <div className="mb-4 flex items-center gap-2 px-2 pt-1 text-lg font-semibold text-brand-800">
          <img src="/favicon.svg" className="size-6" alt="" />
          {settings?.name ?? 'CirclePin'}
        </div>
        <nav className="flex flex-1 flex-col gap-1">
          {nav.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.to === '/'}
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium ${isActive ? 'bg-brand-100 text-brand-800' : 'text-stone-600 hover:bg-stone-100'}`
              }
            >
              {({ isActive }) => (
                <>
                  <n.icon size={20} weight={isActive ? 'fill' : 'regular'} /> {n.label}
                </>
              )}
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
        <span className="font-semibold text-brand-800">{settings?.name ?? 'CirclePin'}</span>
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
              `flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium ${isActive ? 'text-brand-700' : 'text-stone-500'}`
            }
          >
            {({ isActive }) => (
              <>
                <n.icon size={22} weight={isActive ? 'fill' : 'regular'} /> {n.label}
              </>
            )}
          </NavLink>
        ))}
      </nav>
    </div>
  )
}
