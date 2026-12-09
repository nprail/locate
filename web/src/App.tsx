import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import Layout from './components/Layout'
import Activity from './pages/Activity'
import { Join, Login, Setup } from './pages/Auth'
import History from './pages/History'
import MapPage from './pages/MapPage'
import People from './pages/People'
import Places from './pages/Places'
import Settings from './pages/Settings'
import { LiveProvider, SessionProvider, useSession } from './store'

/** Signed-in area: redirects to setup/login when needed, and starts live updates. */
function Private() {
  const { user, config } = useSession()
  if (!user) return <Navigate to={config?.needs_setup ? '/setup' : '/login'} replace />
  return (
    <LiveProvider>
      <Layout />
    </LiveProvider>
  )
}

export default function App() {
  return (
    <SessionProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/setup" element={<Setup />} />
          <Route path="/login" element={<Login />} />
          <Route path="/join/:token" element={<Join />} />
          <Route element={<Private />}>
            <Route index element={<MapPage />} />
            <Route path="activity" element={<Activity />} />
            <Route path="history" element={<History />} />
            <Route path="places" element={<Places />} />
            <Route path="people" element={<People />} />
            <Route path="settings" element={<Settings />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </SessionProvider>
  )
}
