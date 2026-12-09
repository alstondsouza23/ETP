import { Phone } from 'lucide-react'
import { useMemo, useState } from 'react'

import { PersonDrawer } from '../components/PersonDrawer'
import { Badge, Button, Card, Empty, ErrorNote, Select, Spinner, StateBadge, useToast } from '../components/ui'
import { useIncident } from '../context/IncidentContext'
import { useApi } from '../hooks/useApi'
import { api } from '../lib/api'
import { CONFIDENCE_META, STATE_META, timeAgo, VULN_LABEL } from '../lib/format'
import type { PersonState, UnaccountedPerson } from '../lib/types'

export default function UnaccountedPage() {
  const { incident } = useIncident()
  const [personId, setPersonId] = useState<string | null>(null)
  const [stateFilter, setStateFilter] = useState<PersonState | ''>('')
  const [vulnerableOnly, setVulnerableOnly] = useState(false)
  const t = useToast()
  const list = useApi<{ count: number; people: UnaccountedPerson[] }>(incident ? `/api/incidents/${incident.id}/unaccounted` : null, ['persons'], 300)

  const people = useMemo(
    () =>
      (list.data?.people ?? []).filter(
        (p) => (!stateFilter || p.state === stateFilter) && (!vulnerableOnly || p.vulnerabilities.length > 0),
      ),
    [list.data, stateFilter, vulnerableOnly],
  )

  if (!incident) return <Empty>No incident selected.</Empty>

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">Unaccounted people</h1>
          <p className="text-sm text-slate-500">
            Ranked by priority: SOS 50, Unknown 40, Located 30, Team assigned 20, Rescued 15, At risk 10, plus 10 per vulnerability (max 3).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={stateFilter} onChange={(e) => setStateFilter(e.target.value as PersonState | '')} className="w-44">
            <option value="">All states</option>
            {(['SOS', 'UNKNOWN', 'LOCATED', 'RESCUE_ASSIGNED', 'RESCUED', 'AT_RISK'] as PersonState[]).map((s) => (
              <option key={s} value={s}>
                {STATE_META[s].label}
              </option>
            ))}
          </Select>
          <label className="flex items-center gap-1.5 text-sm">
            <input type="checkbox" checked={vulnerableOnly} onChange={(e) => setVulnerableOnly(e.target.checked)} /> Vulnerable only
          </label>
          <Button
            variant="secondary"
            onClick={async () => {
              try {
                const r = await api<{ escalatedToUnknown: number }>(`/api/incidents/${incident.id}/mark-silent`, { body: {} })
                t.toast(`Silence check done: ${r.escalatedToUnknown} escalated to Unknown`)
              } catch (err) {
                t.error(err)
              }
            }}
          >
            Run silence check now
          </Button>
        </div>
      </div>
      <ErrorNote error={list.error} />
      <Card padded={false} title={`${people.length} of ${list.data?.count ?? 0} people`}>
        {list.loading && !list.data ? (
          <Spinner />
        ) : people.length === 0 ? (
          <div className="p-4">
            <Empty>Everyone in this incident is accounted for.</Empty>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs text-slate-500 uppercase">
                <tr>
                  <th className="px-4 py-2">#</th>
                  <th className="px-4 py-2">Person</th>
                  <th className="px-4 py-2">State</th>
                  <th className="px-4 py-2">Priority</th>
                  <th className="px-4 py-2">Vulnerabilities</th>
                  <th className="px-4 py-2">Silent for</th>
                  <th className="px-4 py-2">Location</th>
                  <th className="px-4 py-2">Household</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {people.map((p, i) => (
                  <tr key={p.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setPersonId(p.id)}>
                    <td className="px-4 py-2 text-slate-400 tabular-nums">{i + 1}</td>
                    <td className="px-4 py-2">
                      <div className="font-medium">
                        {p.fullName}
                        {p.age != null && <span className="font-normal text-slate-500">, {p.age}</span>}
                      </div>
                      {p.phone && (
                        <div className="flex items-center gap-1 text-xs text-slate-500">
                          <Phone className="size-3" /> {p.phone}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2">
                      <StateBadge state={p.state} />
                    </td>
                    <td className="px-4 py-2 font-semibold tabular-nums">{p.priority}</td>
                    <td className="px-4 py-2">
                      <div className="flex flex-wrap gap-1">
                        {p.vulnerabilities.map((v) => (
                          <Badge key={v} className="bg-rose-50 text-rose-700 ring-rose-200">
                            {VULN_LABEL[v] ?? v}
                          </Badge>
                        ))}
                      </div>
                    </td>
                    <td className="px-4 py-2 text-slate-600">{p.lastContactAt ? timeAgo(p.lastContactAt) : `${p.minutesSilent ?? 0} min (no contact)`}</td>
                    <td className="px-4 py-2 text-slate-600">{CONFIDENCE_META[p.locationConfidence].label}</td>
                    <td className="px-4 py-2 text-slate-600">
                      {p.householdCode}
                      <div className="max-w-56 truncate text-xs text-slate-400">{p.address}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <PersonDrawer personId={personId} onClose={() => setPersonId(null)} />
      {t.node}
    </div>
  )
}
