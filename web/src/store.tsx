import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  api,
  tokenStore,
  type AppConfig,
  type EventItem,
  type Member,
  type Place,
  type Session,
  type Settings,
  type Units,
} from './api'

// ---------- Session: who is signed in, plus public app config ----------

interface SessionCtx {
  config: AppConfig | null
  user: Session['user'] | null
  signIn: (s: Session) => void
  signOut: () => void
}
const SessionContext = createContext<SessionCtx>(null!)
export const useSession = () => useContext(SessionContext)

export function SessionProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<AppConfig | null>(null)
  const [user, setUser] = useState<Session['user'] | null>(null)
  const [ready, setReady] = useState(false)

  const signOut = useCallback(() => {
    tokenStore.clear()
    setUser(null)
  }, [])

  useEffect(() => {
    ;(async () => {
      setConfig(await api<AppConfig>('GET', '/v1/config'))
      if (tokenStore.get()) {
        try {
          setUser(await api<Session['user']>('GET', '/v1/me'))
        } catch {
          tokenStore.clear()
        }
      }
      setReady(true)
    })().catch(() => setReady(true))
    window.addEventListener('circlepin:signed-out', signOut)
    return () => window.removeEventListener('circlepin:signed-out', signOut)
  }, [signOut])

  const signIn = (s: Session) => {
    tokenStore.set(s.token)
    setUser(s.user)
    setConfig((c) => c && { ...c, needs_setup: false })
  }

  if (!ready) return <div className="grid h-full place-items-center text-stone-500">Loading…</div>
  return <SessionContext.Provider value={{ config, user, signIn, signOut }}>{children}</SessionContext.Provider>
}

// ---------- Live: household data kept fresh by the WebSocket ----------

interface LiveCtx {
  members: Member[]
  places: Place[]
  events: EventItem[]
  settings: Settings | null
  connected: boolean
  me: Member | undefined
  reload: () => void
}
const LiveContext = createContext<LiveCtx>(null!)
export const useLive = () => useContext(LiveContext)
/** The household's unit system, for formatting distances and speeds. */
export const useUnits = (): Units => useLive().settings?.units ?? 'metric'

export function LiveProvider({ children }: { children: ReactNode }) {
  const { user } = useSession()
  const [members, setMembers] = useState<Member[]>([])
  const [places, setPlaces] = useState<Place[]>([])
  const [events, setEvents] = useState<EventItem[]>([])
  const [settings, setSettings] = useState<Settings | null>(null)
  const [connected, setConnected] = useState(false)

  const load = {
    members: () => api<Member[]>('GET', '/v1/members').then(setMembers),
    places: () => api<Place[]>('GET', '/v1/places').then(setPlaces),
    events: () => api<EventItem[]>('GET', '/v1/events?limit=100').then(setEvents),
    settings: () => api<Settings>('GET', '/v1/settings').then(setSettings),
  }
  const reload = () => Object.values(load).forEach((f) => f().catch(() => {}))
  const reloadRef = useRef(reload)
  reloadRef.current = reload

  useEffect(() => {
    let ws: WebSocket | undefined
    let retry: ReturnType<typeof setTimeout>
    let closed = false

    const connect = () => {
      ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/v1/live`)
      ws.onopen = () => ws!.send(JSON.stringify({ type: 'auth', token: tokenStore.get() }))
      ws.onmessage = (e) => {
        const msg = JSON.parse(e.data)
        switch (msg.type) {
          case 'ready':
            setConnected(true)
            reloadRef.current()
            break // resync after (re)connect
          case 'member.updated':
            setMembers((ms) =>
              ms.some((m) => m.id === msg.member.id)
                ? ms.map((m) => (m.id === msg.member.id ? msg.member : m))
                : [...ms, msg.member],
            )
            break
          case 'members.changed':
            load.members()
            break
          case 'event.created':
            setEvents((es) => [msg.event, ...es.filter((x) => x.id !== msg.event.id)].slice(0, 200))
            break
          case 'places.changed':
            load.places()
            break
          case 'settings.changed':
            load.settings()
            break
        }
      }
      ws.onclose = () => {
        setConnected(false)
        if (!closed) retry = setTimeout(connect, 3000)
      }
    }
    connect()
    return () => {
      closed = true
      clearTimeout(retry)
      ws?.close()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <LiveContext.Provider
      value={{ members, places, events, settings, connected, me: members.find((m) => m.id === user?.id), reload }}
    >
      {children}
    </LiveContext.Provider>
  )
}
