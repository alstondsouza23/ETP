import { lazy, Suspense } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'

import { Spinner } from './components/ui'
import { AuthProvider, useAuth } from './context/AuthContext'
import { IncidentProvider } from './context/IncidentContext'
import { LiveProvider } from './context/LiveContext'
import { AppLayout } from './layouts/AppLayout'
import type { Role } from './lib/types'
import { LoginPage } from './pages/LoginPage'

const DashboardPage = lazy(() => import('./pages/DashboardPage'))
const MapPage = lazy(() => import('./pages/MapPage'))
const UnaccountedPage = lazy(() => import('./pages/UnaccountedPage'))
const RescuePage = lazy(() => import('./pages/RescuePage'))
const SheltersPage = lazy(() => import('./pages/SheltersPage'))
const MissingPage = lazy(() => import('./pages/MissingPage'))
const PlanPage = lazy(() => import('./pages/PlanPage'))
const AlertsPage = lazy(() => import('./pages/AlertsPage'))
const RiskPage = lazy(() => import('./pages/RiskPage'))
const IncidentsPage = lazy(() => import('./pages/IncidentsPage'))
const RegistryPage = lazy(() => import('./pages/RegistryPage'))
const MeshPage = lazy(() => import('./pages/MeshPage'))
const SystemPage = lazy(() => import('./pages/SystemPage'))
const DataEntryPage = lazy(() => import('./pages/DataEntryPage'))

const HOME: Record<Role, string> = { ADMIN: '/', RESCUE: '/rescue', SHELTER: '/shelters' }

function Guard({ roles, children }: { roles: Role[]; children: React.ReactNode }) {
  const { staff } = useAuth()
  if (!staff) return null
  if (!roles.includes(staff.role)) return <Navigate to={HOME[staff.role]} replace />
  return <Suspense fallback={<Spinner />}>{children}</Suspense>
}

function AuthedApp() {
  const { staff, loading } = useAuth()
  if (loading) return <Spinner label="Restoring session…" />
  if (!staff) return <LoginPage />
  const A: Role[] = ['ADMIN']
  return (
    <LiveProvider>
      <IncidentProvider>
        <Routes>
          <Route element={<AppLayout />}>
            <Route index element={<Guard roles={A}><DashboardPage /></Guard>} />
            <Route path="map" element={<Guard roles={A}><MapPage /></Guard>} />
            <Route path="unaccounted" element={<Guard roles={A}><UnaccountedPage /></Guard>} />
            <Route path="rescue" element={<Guard roles={['ADMIN', 'RESCUE']}><RescuePage /></Guard>} />
            <Route path="shelters" element={<Guard roles={['ADMIN', 'SHELTER']}><SheltersPage /></Guard>} />
            <Route path="missing" element={<Guard roles={['ADMIN', 'SHELTER']}><MissingPage /></Guard>} />
            <Route path="plan" element={<Guard roles={A}><PlanPage /></Guard>} />
            <Route path="alerts" element={<Guard roles={A}><AlertsPage /></Guard>} />
            <Route path="risk" element={<Guard roles={A}><RiskPage /></Guard>} />
            <Route path="incidents" element={<Guard roles={A}><IncidentsPage /></Guard>} />
            <Route path="registry" element={<Guard roles={A}><RegistryPage /></Guard>} />
            <Route path="data-entry" element={<Guard roles={A}><DataEntryPage /></Guard>} />
            <Route path="mesh" element={<Guard roles={A}><MeshPage /></Guard>} />
            <Route path="system" element={<Guard roles={A}><SystemPage /></Guard>} />
            <Route path="*" element={<Navigate to={HOME[staff.role]} replace />} />
          </Route>
        </Routes>
      </IncidentProvider>
    </LiveProvider>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <AuthedApp />
      </AuthProvider>
    </BrowserRouter>
  )
}
