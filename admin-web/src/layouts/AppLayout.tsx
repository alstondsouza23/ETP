import {
  AlertTriangle,
  Bell,
  ClipboardList,
  FileSearch,
  FilePlus2,
  Flame,
  Home,
  LayoutDashboard,
  LogOut,
  Map as MapIcon,
  Network,
  Radar,
  ScanFace,
  ShieldCheck,
  Siren,
  Truck,
  Users,
} from 'lucide-react'
import { NavLink, Outlet, useNavigate } from 'react-router-dom'

import { Badge, Button, Select } from '../components/ui'
import { useAuth } from '../context/AuthContext'
import { useIncident } from '../context/IncidentContext'
import { useLive } from '../context/LiveContext'
import { cx } from '../lib/format'
import type { Role } from '../lib/types'

const NAV: Array<{ to: string; label: string; icon: typeof Home; roles: Role[]; group: string }> = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, roles: ['ADMIN'], group: 'Situation' },
  { to: '/map', label: 'Live map', icon: MapIcon, roles: ['ADMIN'], group: 'Situation' },
  { to: '/unaccounted', label: 'Unaccounted', icon: AlertTriangle, roles: ['ADMIN'], group: 'Situation' },
  { to: '/rescue', label: 'Rescue', icon: Truck, roles: ['ADMIN', 'RESCUE'], group: 'Operations' },
  { to: '/shelters', label: 'Shelters', icon: Home, roles: ['ADMIN', 'SHELTER'], group: 'Operations' },
  { to: '/missing', label: 'Missing persons', icon: ScanFace, roles: ['ADMIN', 'SHELTER'], group: 'Operations' },
  { to: '/plan', label: 'Resource plan', icon: ClipboardList, roles: ['ADMIN'], group: 'Operations' },
  { to: '/alerts', label: 'Alerts', icon: Bell, roles: ['ADMIN'], group: 'Preparedness' },
  { to: '/risk', label: 'Zones & risk', icon: Radar, roles: ['ADMIN'], group: 'Preparedness' },
  { to: '/incidents', label: 'Incidents', icon: Siren, roles: ['ADMIN'], group: 'Preparedness' },
  { to: '/registry', label: 'Registry', icon: Users, roles: ['ADMIN'], group: 'Preparedness' },
  { to: '/data-entry', label: 'Data entry', icon: FilePlus2, roles: ['ADMIN'], group: 'Preparedness' },
  { to: '/mesh', label: 'Mesh simulator', icon: Network, roles: ['ADMIN'], group: 'Tools' },
  { to: '/system', label: 'System & audit', icon: FileSearch, roles: ['ADMIN'], group: 'Tools' },
]

export function AppLayout() {
  const { staff, logout } = useAuth()
  const { connected, lastAlert, dismissAlert } = useLive()
  const { incidents, incident, setIncidentId } = useIncident()
  const navigate = useNavigate()
  if (!staff) return null
  const items = NAV.filter((n) => n.roles.includes(staff.role))
  const groups = [...new Set(items.map((i) => i.group))]

  return (
    <div className="flex min-h-screen bg-slate-50">
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col bg-slate-900 text-slate-300 md:flex">
        <div className="flex items-center gap-2 px-5 py-5">
          <div className="flex size-9 items-center justify-center rounded-lg bg-red-600 text-white">
            <ShieldCheck className="size-5" />
          </div>
          <div>
            <div className="text-base leading-tight font-bold text-white">Abhedya</div>
            <div className="text-[11px] text-slate-400">Coordinator console</div>
          </div>
        </div>
        <nav className="flex-1 space-y-4 overflow-y-auto px-3 pb-4">
          {groups.map((g) => (
            <div key={g}>
              <div className="px-2 pb-1 text-[10px] font-semibold tracking-wider text-slate-500 uppercase">{g}</div>
              {items
                .filter((i) => i.group === g)
                .map((i) => (
                  <NavLink
                    key={i.to}
                    to={i.to}
                    end={i.to === '/'}
                    className={({ isActive }) =>
                      cx(
                        'flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm transition-colors',
                        isActive ? 'bg-slate-800 font-medium text-white' : 'hover:bg-slate-800/60 hover:text-white',
                      )
                    }
                  >
                    <i.icon className="size-4" />
                    {i.label}
                  </NavLink>
                ))}
            </div>
          ))}
        </nav>
        <div className="border-t border-slate-800 p-4 text-xs">
          <div className="font-medium text-white">{staff.name}</div>
          <div className="text-slate-400">{staff.role}</div>
          <button onClick={logout} className="mt-2 flex items-center gap-1.5 text-slate-400 hover:text-white">
            <LogOut className="size-3.5" /> Sign out
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-[1100] flex flex-wrap items-center gap-3 border-b border-slate-200 bg-white/95 px-4 py-2.5 backdrop-blur md:px-6">
          <div className="flex items-center gap-2 md:hidden">
            <ShieldCheck className="size-5 text-red-600" />
            <span className="font-bold">Abhedya</span>
          </div>
          <div className="flex min-w-0 items-center gap-2">
            <Flame className={cx('size-4 shrink-0', incident?.status === 'ACTIVE' ? 'text-red-600' : 'text-slate-400')} />
            <Select
              aria-label="Incident"
              className="max-w-[22rem] py-1.5"
              value={incident?.id ?? ''}
              onChange={(e) => setIncidentId(e.target.value)}
            >
              {incidents.length === 0 && <option value="">No incidents</option>}
              {incidents.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.status === 'ACTIVE' ? '● ' : ''}
                  {i.name} ({i.status.toLowerCase()})
                </option>
              ))}
            </Select>
            {incident && (
              <Badge className={incident.status === 'ACTIVE' ? 'bg-red-50 text-red-700 ring-red-200' : undefined}>
                {incident.status}
              </Badge>
            )}
          </div>
          <div className="ml-auto flex items-center gap-3">
            <span className={cx('flex items-center gap-1.5 text-xs', connected ? 'text-emerald-600' : 'text-slate-400')}>
              <span className={cx('size-2 rounded-full', connected ? 'animate-pulse bg-emerald-500' : 'bg-slate-300')} />
              {connected ? 'Live' : 'Offline'}
            </span>
            <select
              className="rounded-md border border-slate-200 px-2 py-1 text-sm md:hidden"
              onChange={(e) => navigate(e.target.value)}
              value=""
              aria-label="Navigate"
            >
              <option value="" disabled>
                Menu
              </option>
              {items.map((i) => (
                <option key={i.to} value={i.to}>
                  {i.label}
                </option>
              ))}
            </select>
            <button onClick={logout} className="text-slate-400 hover:text-slate-700 md:hidden" aria-label="Sign out">
              <LogOut className="size-4" />
            </button>
          </div>
        </header>

        {lastAlert && staff.role === 'ADMIN' && (
          <div className="flex flex-wrap items-center gap-3 bg-red-600 px-6 py-2.5 text-sm text-white">
            <Siren className="size-4 animate-pulse" />
            <span className="font-semibold">Approval needed:</span>
            <span className="min-w-0 flex-1 truncate">
              {lastAlert.title}. {lastAlert.reason}
            </span>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                dismissAlert()
                navigate('/alerts')
              }}
            >
              Review
            </Button>
            <button onClick={dismissAlert} className="text-white/80 hover:text-white">
              Dismiss
            </button>
          </div>
        )}

        <main className="min-w-0 flex-1 p-4 md:p-6">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
