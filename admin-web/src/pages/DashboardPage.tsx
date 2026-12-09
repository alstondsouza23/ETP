import { Bell, RefreshCw, Sparkles } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'

import { HeadcountStats, StateBar } from '../components/Headcount'
import { LiveMap } from '../components/LiveMap'
import { PersonDrawer } from '../components/PersonDrawer'
import { Badge, Button, Card, Empty, ErrorNote, Spinner, TierBadge } from '../components/ui'
import { useIncident } from '../context/IncidentContext'
import { useApi } from '../hooks/useApi'
import { clock, STATE_META } from '../lib/format'
import type { Alert, Headcount, PersonEvent } from '../lib/types'

export default function DashboardPage() {
  const { incident } = useIncident()
  const [personId, setPersonId] = useState<string | null>(null)
  const id = incident?.id ?? null
  const hc = useApi<{ headcount: Headcount }>(id ? `/api/incidents/${id}/headcount` : null, ['persons', 'sos_reports'], 250)
  const events = useApi<{ events: PersonEvent[] }>(id ? `/api/incidents/${id}/events?limit=40` : null, ['persons'], 300)
  const summary = useApi<{ summary: string; source: string; generatedAt: string }>(id ? `/api/incidents/${id}/summary` : null)
  const pending = useApi<{ alerts: Alert[] }>('/api/alerts?status=PENDING_APPROVAL', ['alerts'])

  if (!incident) {
    return (
      <Empty>
        No incidents yet. <Link className="text-blue-600 underline" to="/incidents">Create one</Link> after{' '}
        <Link className="text-blue-600 underline" to="/registry">importing the registry</Link>.
      </Empty>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold">{incident.name}</h1>
          <p className="text-sm text-slate-500">
            {incident.hazardType.toLowerCase()} · {incident.zones.map((z) => z.name).join(', ')}
            {incident.activatedAt ? ` · activated ${clock(incident.activatedAt)}` : ' · not activated yet'}
          </p>
        </div>
        {incident.status === 'DRAFT' && (
          <Link to="/incidents">
            <Button variant="danger">Activate incident</Button>
          </Link>
        )}
      </div>

      {pending.data && pending.data.alerts.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-red-200 bg-red-50 p-3 text-sm">
          <Bell className="size-4 text-red-600" />
          <b className="text-red-800">{pending.data.alerts.length} alert(s) waiting for approval:</b>
          <span className="min-w-0 flex-1 truncate text-red-800">{pending.data.alerts[0]!.title}</span>
          <TierBadge tier={pending.data.alerts[0]!.tier} />
          <Link to="/alerts">
            <Button size="sm" variant="danger">
              Review
            </Button>
          </Link>
        </div>
      )}

      {hc.loading && !hc.data ? <Spinner /> : hc.data ? <HeadcountStats h={hc.data.headcount} /> : <ErrorNote error={hc.error} />}

      {hc.data && (
        <Card>
          <StateBar h={hc.data.headcount} />
        </Card>
      )}

      <div className="grid gap-4 xl:grid-cols-3">
        <div className="xl:col-span-2">
          <LiveMap incidentId={id} height={560} onSelectPerson={setPersonId} />
        </div>
        <div className="space-y-4">
          <Card
            title={
              <span className="flex items-center gap-1.5">
                <Sparkles className="size-4 text-violet-600" /> Situation summary
              </span>
            }
            actions={
              <>
                {summary.data && <Badge>{summary.data.source === 'LLM' ? 'AI' : 'Template'}</Badge>}
                <Button size="sm" variant="ghost" onClick={() => void summary.reload()} aria-label="Refresh summary">
                  <RefreshCw className="size-3.5" />
                </Button>
              </>
            }
          >
            {summary.loading && !summary.data ? (
              <Spinner label="Writing summary…" />
            ) : summary.data ? (
              <div>
                <div className="space-y-1 text-sm whitespace-pre-line text-slate-700">{summary.data.summary}</div>
                <div className="mt-2 text-[11px] text-slate-400">Generated {clock(summary.data.generatedAt)}. The AI summarises; coordinators decide.</div>
              </div>
            ) : (
              <ErrorNote error={summary.error} />
            )}
          </Card>

          <Card title="Live events" padded={false}>
            <ul className="max-h-[23rem] divide-y divide-slate-100 overflow-y-auto">
              {events.data?.events.length === 0 && <li className="p-4 text-sm text-slate-500">No events yet.</li>}
              {events.data?.events.map((e) => (
                <li key={e.id} className="flash flex items-start gap-2 px-4 py-2 text-sm">
                  <span className="mt-1.5 size-2 shrink-0 rounded-full" style={{ background: STATE_META[e.toState].color }} />
                  <div className="min-w-0 flex-1">
                    <button className="font-medium hover:underline" onClick={() => setPersonId(e.personId ?? null)}>
                      {e.fullName}
                    </button>{' '}
                    <span className="text-slate-500">→ {STATE_META[e.toState].label}</span>
                    <div className="truncate text-xs text-slate-400">
                      {clock(e.createdAt)} · {e.source.toLowerCase()}
                      {e.note ? ` · ${e.note}` : ''}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
      <PersonDrawer personId={personId} onClose={() => setPersonId(null)} />
    </div>
  )
}
