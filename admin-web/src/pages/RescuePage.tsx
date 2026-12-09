import { Compass, Copy, MapPin, MessageSquare, Radio, Smartphone, Sparkles, Users } from 'lucide-react'
import { useEffect, useState } from 'react'

import { LiveMap } from '../components/LiveMap'
import { Badge, Button, Card, ConfirmButton, Empty, ErrorNote, Select, Spinner, StateBadge, useToast } from '../components/ui'
import { useAuth } from '../context/AuthContext'
import { useIncident } from '../context/IncidentContext'
import { useApi } from '../hooks/useApi'
import { api } from '../lib/api'
import { CONFIDENCE_META, cx, distance, NEED_LABEL, timeAgo, VULN_LABEL } from '../lib/format'
import type { Assignment, QueueItem, Team } from '../lib/types'
import { formatDistance, formatDuration, getShortestPath, type ShortestRoute } from '../utils/shortestPath'

const URGENCY_TONE = ['', 'bg-slate-100 text-slate-700', 'bg-sky-100 text-sky-800', 'bg-amber-100 text-amber-800', 'bg-orange-100 text-orange-800', 'bg-red-600 text-white']
const CHANNEL_ICON: Record<string, typeof Smartphone> = { APP: Smartphone, MESH: Radio, SMS: MessageSquare, ADMIN: Users, API: Users }
const NEXT_STEPS: Record<string, Array<Assignment['status']>> = {
  ASSIGNED: ['EN_ROUTE', 'ON_SITE', 'EVACUATED', 'FAILED'],
  EN_ROUTE: ['ON_SITE', 'EVACUATED', 'FAILED'],
  ON_SITE: ['EVACUATED', 'FAILED'],
}

function QueueCard({ s, teams, isAdmin, onAssigned }: { s: QueueItem; teams: Team[]; isAdmin: boolean; onAssigned: (msg: string) => void }) {
  const available = teams.filter((t) => t.status === 'AVAILABLE')
  const [teamId, setTeamId] = useState<string>(s.suggestedTeamId ?? available[0]?.id ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const Icon = CHANNEL_ICON[s.channel] ?? Smartphone

  const selectedTeam = teams.find((t) => t.id === teamId)
  const [routePreview, setRoutePreview] = useState<ShortestRoute | null>(null)

  useEffect(() => {
    if (selectedTeam?.lat != null && selectedTeam?.lng != null && s.lat != null && s.lng != null) {
      let cancelled = false
      getShortestPath(selectedTeam.lat, selectedTeam.lng, s.lat, s.lng).then((r) => {
        if (!cancelled) setRoutePreview(r)
      })
      return () => {
        cancelled = true
      }
    } else {
      setRoutePreview(null)
    }
  }, [selectedTeam, s.lat, s.lng])

  const assign = async () => {
    setBusy(true)
    setError(null)
    try {
      const r = await api<{ teamName: string }>('/api/rescue/assign', { body: { sosId: s.id, teamId } })
      onAssigned(`${r.teamName} assigned`)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className={cx('rounded-md px-2 py-0.5 text-xs font-bold', URGENCY_TONE[s.urgency])}>U{s.urgency}</span>
        <span className="font-semibold">{NEED_LABEL[s.needCode] ?? s.needCode}</span>
        {s.reportCount > 1 && (
          <Badge className="bg-violet-50 text-violet-700 ring-violet-200">
            <Copy className="size-3" /> {s.reportCount} reports merged
          </Badge>
        )}
        <Badge>
          <Icon className="size-3" /> {s.channel}
        </Badge>
        <span className="ml-auto text-xs text-slate-500">{timeAgo(s.createdAt)}</span>
      </div>
      {s.message && <p className="mt-2 text-sm text-slate-700">“{s.message}”</p>}
      {s.aiSummary && (
        <p className="mt-1 flex items-start gap-1.5 text-xs text-violet-700">
          <Sparkles className="mt-0.5 size-3 shrink-0" />
          <span>
            {s.aiSource === 'LLM' ? 'AI triage' : 'Rule triage'}: {s.aiSummary}
            {s.aiNeedCode && ` · ${NEED_LABEL[s.aiNeedCode] ?? s.aiNeedCode}`}
            {s.aiUrgency && ` · urgency ${s.aiUrgency}`}
          </span>
        </p>
      )}
      {s.possibleDuplicateOf && (
        <p className="mt-1 rounded bg-amber-50 px-2 py-1 text-xs text-amber-800">
          Possible duplicate of {s.possibleDuplicateOf.slice(0, 8)}: {s.duplicateReason}
        </p>
      )}
      <div className="mt-2 space-y-1">
        {s.people.map((p) => (
          <div key={p.id} className="flex flex-wrap items-center gap-1.5 text-sm">
            <span className="font-medium">{p.fullName}</span>
            {p.age != null && <span className="text-slate-500">{p.age}</span>}
            <StateBadge state={p.state} />
            {p.vulnerabilities.map((v) => (
              <Badge key={v} className="bg-rose-50 text-rose-700 ring-rose-200">
                {VULN_LABEL[v] ?? v}
              </Badge>
            ))}
          </div>
        ))}
        {s.people.length === 0 && <div className="text-sm text-slate-500">No registered people linked (reported by {s.reporterPhone ?? 'unknown'}).</div>}
      </div>
      <div className="mt-2 flex items-center gap-1 text-xs text-slate-500">
        <MapPin className="size-3" />
        {s.lat != null ? `${s.lat.toFixed(5)}, ${s.lng?.toFixed(5)}` : 'No location'} · {s.locationConfidence ? CONFIDENCE_META[s.locationConfidence].label : '—'}
      </div>
      {isAdmin && (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
          <Select value={teamId} onChange={(e) => setTeamId(e.target.value)} className="w-auto flex-1 py-1.5">
            {available.length === 0 && <option value="">No team available</option>}
            {available.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
                {t.id === s.suggestedTeamId ? ` (nearest, ${distance(s.suggestedTeamDistanceM)})` : ''}
              </option>
            ))}
          </Select>
          <Button onClick={() => void assign()} loading={busy} disabled={!teamId}>
            Assign team
          </Button>
          {routePreview && (
            <div className="flex w-full items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50/80 px-2.5 py-1 text-xs text-blue-900">
              <Compass className="size-3.5 text-blue-600 shrink-0" />
              <span>
                Shortest path from <b>{selectedTeam?.name}</b>: <b>{formatDistance(routePreview.distanceM)}</b> (~{formatDuration(routePreview.durationS)} via {routePreview.source === 'ROAD_NETWORK' ? 'roads' : 'tactical vector'})
              </span>
            </div>
          )}
          <div className="w-full">
            <ErrorNote error={error} />
          </div>
        </div>
      )}
    </div>
  )
}

function AssignmentRouteBadge({ a, onFocus, isFocused }: { a: Assignment; onFocus: () => void; isFocused: boolean }) {
  const [route, setRoute] = useState<ShortestRoute | null>(null)

  useEffect(() => {
    if (a.teamLat != null && a.teamLng != null && a.lat != null && a.lng != null) {
      let cancelled = false
      getShortestPath(a.teamLat, a.teamLng, a.lat, a.lng).then((r) => {
        if (!cancelled) setRoute(r)
      })
      return () => {
        cancelled = true
      }
    }
  }, [a.teamLat, a.teamLng, a.lat, a.lng])

  if (!route) return null

  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-800 border border-emerald-200">
        <Compass className="size-3 text-emerald-600" />
        Shortest path: {formatDistance(route.distanceM)} ({formatDuration(route.durationS)})
      </span>
      <button
        type="button"
        onClick={onFocus}
        className={cx(
          'rounded px-2 py-0.5 text-xs font-medium border transition-colors cursor-pointer',
          isFocused ? 'bg-amber-100 border-amber-300 text-amber-800 shadow-xs' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-slate-900',
        )}
      >
        {isFocused ? 'Route highlighted on map' : 'View route on map'}
      </button>
    </div>
  )
}

export default function RescuePage() {
  const { staff } = useAuth()
  const { incident } = useIncident()
  const t = useToast()
  const isAdmin = staff?.role === 'ADMIN'
  const [focusedAssignmentId, setFocusedAssignmentId] = useState<string | null>(null)
  const queue = useApi<{ queue: QueueItem[] }>(`/api/rescue/queue${incident ? `?incidentId=${incident.id}` : ''}`, ['sos_reports', 'assignments'], 250)
  const teams = useApi<{ teams: Team[] }>('/api/rescue/teams', ['rescue_teams', 'assignments'], 250)
  const assignments = useApi<{ assignments: Assignment[] }>('/api/rescue/assignments', ['assignments', 'persons'], 250)

  const update = async (a: Assignment, status: Assignment['status']) => {
    try {
      await api(`/api/rescue/assignments/${a.id}`, { method: 'PATCH', body: { status } })
      t.toast(`${a.teamName}: ${status.replace('_', ' ').toLowerCase()}`)
    } catch (err) {
      t.error(err)
    }
  }

  const setTeamStatus = async (team: Team, status: 'AVAILABLE' | 'OFFLINE') => {
    try {
      await api(`/api/rescue/teams/${team.id}`, { method: 'PATCH', body: { status } })
    } catch (err) {
      t.error(err)
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold">Rescue operations</h1>
        <p className="text-sm text-slate-500">
          {isAdmin ? 'Open SOS reports by urgency. Duplicates are merged automatically; AI triage is advisory.' : `Assignments for your team. Report progress as you go.`}
        </p>
      </div>

      <div className="grid gap-4 xl:grid-cols-5">
        <div className="space-y-3 xl:col-span-3">
          <Card title={`SOS queue (${queue.data?.queue.length ?? 0})`} padded={false}>
            <div className="space-y-3 p-3">
              <ErrorNote error={queue.error} />
              {queue.loading && !queue.data && <Spinner />}
              {queue.data?.queue.length === 0 && <Empty>No open SOS reports.</Empty>}
              {queue.data?.queue.map((s) => (
                <QueueCard key={s.id} s={s} teams={teams.data?.teams ?? []} isAdmin={isAdmin} onAssigned={(m) => t.toast(m)} />
              ))}
            </div>
          </Card>

          <Card title={`Active assignments (${assignments.data?.assignments.length ?? 0})`} padded={false}>
            <div className="divide-y divide-slate-100">
              {assignments.data?.assignments.length === 0 && (
                <div className="p-4">
                  <Empty>No active assignments.</Empty>
                </div>
              )}
              {assignments.data?.assignments.map((a) => (
                <div key={a.id} className="flex flex-wrap items-center gap-3 p-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold">{a.teamName}</span>
                      <Badge className="bg-blue-50 text-blue-700 ring-blue-200">{a.status.replace('_', ' ')}</Badge>
                      <span className="text-sm text-slate-500">
                        {NEED_LABEL[a.needCode] ?? a.needCode} · U{a.urgency}
                      </span>
                    </div>
                    <div className="text-sm text-slate-600">{(a.people ?? []).map((p) => p.fullName).join(', ') || 'No registered people'}</div>
                    {(a.aiSummary || a.message) && <div className="text-xs text-slate-500">{a.aiSummary ?? a.message}</div>}
                    <AssignmentRouteBadge
                      a={a}
                      isFocused={focusedAssignmentId === a.id}
                      onFocus={() => setFocusedAssignmentId(focusedAssignmentId === a.id ? null : a.id)}
                    />
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {(NEXT_STEPS[a.status] ?? []).map((st) =>
                      st === 'FAILED' ? (
                        <ConfirmButton key={st} size="sm" variant="secondary" confirmLabel="Mark failed" onConfirm={() => update(a, st)}>
                          Failed
                        </ConfirmButton>
                      ) : (
                        <Button key={st} size="sm" variant={st === 'EVACUATED' ? 'success' : 'secondary'} onClick={() => void update(a, st)}>
                          {st === 'EN_ROUTE' ? 'En route' : st === 'ON_SITE' ? 'On site' : 'Evacuated'}
                        </Button>
                      ),
                    )}
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>

        <div className="space-y-4 xl:col-span-2">
          <LiveMap
            layers={['zones', 'shelters', 'teams', 'sos', 'routes']}
            height={420}
            showLegend={false}
            focusedRouteAssignmentId={focusedAssignmentId}
          />
          <Card title="Teams" padded={false}>
            <ul className="divide-y divide-slate-100">
              {teams.data?.teams.map((tm) => (
                <li key={tm.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                  <span className={cx('size-2.5 rounded-full', tm.status === 'AVAILABLE' ? 'bg-emerald-500' : tm.status === 'BUSY' ? 'bg-violet-500' : 'bg-slate-300')} />
                  <div className="min-w-0 flex-1">
                    <div className="font-medium">{tm.name}</div>
                    <div className="text-xs text-slate-500">
                      {tm.membersCount} members · {tm.capabilities.join(', ')}
                    </div>
                  </div>
                  <Badge>{tm.status}</Badge>
                  {tm.status !== 'BUSY' && (isAdmin || staff?.teamId === tm.id) && (
                    <Button size="sm" variant="ghost" onClick={() => void setTeamStatus(tm, tm.status === 'AVAILABLE' ? 'OFFLINE' : 'AVAILABLE')}>
                      {tm.status === 'AVAILABLE' ? 'Set offline' : 'Set available'}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
      {t.node}
    </div>
  )
}
