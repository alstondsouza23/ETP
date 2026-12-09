import { Cpu, Sparkles } from 'lucide-react'
import { useState } from 'react'

import { Badge, Button, Card, ConfirmButton, Empty, ErrorNote, Spinner, useToast } from '../components/ui'
import { useIncident } from '../context/IncidentContext'
import { useApi } from '../hooks/useApi'
import { api } from '../lib/api'
import { dateTime } from '../lib/format'

interface Plan {
  id: string
  status: 'PROPOSED' | 'APPROVED' | 'REJECTED'
  explanation: string
  explanationSource: string
  createdBy: string
  approvedBy: string | null
  approvedAt: string | null
  createdAt: string
  plan: {
    solver: string
    status: string
    people_assigned: number
    people_total: number
    assignments: Array<{ household_id: string; code: string; shelter_name: string; people: number; distance_km: number }>
    shelter_summary: Array<{ shelter_id: string; name: string; people: number; vulnerable: number; medical: number; reasons: string[]; capacity_remaining: number }>
    unassigned: Array<{ household_id: string; code: string; people: number }>
    resources: Array<{ item: string; quantity: number; unit: string; reason: string }>
    needs: Record<string, number>
    notes: string[]
  }
}

export default function PlanPage() {
  const { incident } = useIncident()
  const t = useToast()
  const plans = useApi<{ plans: Plan[] }>(incident ? `/api/incidents/${incident.id}/plans` : null, ['resource_plans'])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  if (!incident) return <Empty>No incident selected.</Empty>
  const plan = plans.data?.plans.find((p) => p.id === selected) ?? plans.data?.plans[0]

  const generate = async () => {
    setBusy(true)
    setError(null)
    try {
      const r = await api<{ plan: Plan }>(`/api/incidents/${incident.id}/plan`, { body: {} })
      setSelected(r.plan.id)
      await plans.reload()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const decide = async (id: string, decision: 'approve' | 'reject') => {
    try {
      await api(`/api/plans/${id}/${decision}`, { body: {} })
      t.toast(decision === 'approve' ? 'Plan approved' : 'Plan rejected')
      await plans.reload()
    } catch (err) {
      t.error(err)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">Resource plan</h1>
          <p className="text-sm text-slate-500">
            OR-Tools assigns whole households to shelters (capacity, distance, medics, cold storage, road access). Needs come from the registry. The AI explains the plan; a coordinator approves it.
          </p>
        </div>
        <Button onClick={() => void generate()} loading={busy}>
          <Cpu className="size-4" /> Generate plan
        </Button>
      </div>
      <ErrorNote error={error} />
      {plans.loading && !plans.data && <Spinner />}
      {plans.data?.plans.length === 0 && <Empty>No plans yet for this incident. Generate one once people need shelter.</Empty>}

      {plan && (
        <div className="grid gap-4 xl:grid-cols-3">
          <div className="space-y-4 xl:col-span-2">
            <Card
              title={
                <span className="flex items-center gap-2">
                  <Sparkles className="size-4 text-violet-600" /> Plan explanation
                  <Badge>{plan.explanationSource === 'LLM' ? 'AI' : 'Template'}</Badge>
                  <Badge className={plan.status === 'APPROVED' ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : plan.status === 'REJECTED' ? 'bg-red-50 text-red-700 ring-red-200' : 'bg-amber-50 text-amber-700 ring-amber-200'}>
                    {plan.status}
                  </Badge>
                </span>
              }
              actions={
                plan.status === 'PROPOSED' && (
                  <>
                    <ConfirmButton size="sm" variant="success" confirmLabel="Approve plan" onConfirm={() => decide(plan.id, 'approve')}>
                      Approve
                    </ConfirmButton>
                    <Button size="sm" variant="ghost" onClick={() => void decide(plan.id, 'reject')}>
                      Reject
                    </Button>
                  </>
                )
              }
            >
              <div className="text-sm whitespace-pre-line text-slate-700">{plan.explanation}</div>
              <div className="mt-3 text-xs text-slate-500">
                Solver {plan.plan.solver} ({plan.plan.status}) · {plan.plan.people_assigned}/{plan.plan.people_total} people placed · created {dateTime(plan.createdAt)} by {plan.createdBy}
                {plan.approvedBy && ` · ${plan.status.toLowerCase()} by ${plan.approvedBy}`}
              </div>
            </Card>

            <div className="grid gap-3 md:grid-cols-3">
              {plan.plan.shelter_summary.map((s) => (
                <div key={s.shelter_id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                  <div className="text-sm font-semibold">{s.name}</div>
                  <div className="mt-1 text-3xl font-bold tabular-nums">{s.people}</div>
                  <div className="text-xs text-slate-500">
                    people · {s.vulnerable} vulnerable · {s.medical} medical
                  </div>
                  <ul className="mt-2 space-y-0.5 text-xs text-slate-600">
                    {s.reasons.map((r) => (
                      <li key={r} className={r.startsWith('WARNING') ? 'text-red-600' : ''}>
                        • {r}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>

            <Card title="Household assignments" padded={false}>
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-left text-xs text-slate-500 uppercase">
                  <tr>
                    <th className="px-4 py-2">Household</th>
                    <th className="px-4 py-2">Shelter</th>
                    <th className="px-4 py-2">People</th>
                    <th className="px-4 py-2">Distance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {plan.plan.assignments.map((a) => (
                    <tr key={a.household_id}>
                      <td className="px-4 py-2">{a.code}</td>
                      <td className="px-4 py-2">{a.shelter_name}</td>
                      <td className="px-4 py-2 tabular-nums">{a.people}</td>
                      <td className="px-4 py-2 tabular-nums">{a.distance_km} km</td>
                    </tr>
                  ))}
                  {plan.plan.unassigned.map((u) => (
                    <tr key={u.household_id} className="bg-red-50">
                      <td className="px-4 py-2">{u.code}</td>
                      <td className="px-4 py-2 text-red-700">No capacity</td>
                      <td className="px-4 py-2 tabular-nums">{u.people}</td>
                      <td className="px-4 py-2">—</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          </div>

          <div className="space-y-4">
            <Card title="Supplies (registry-derived)" padded={false}>
              <ul className="divide-y divide-slate-100">
                {plan.plan.resources.map((r) => (
                  <li key={r.item} className="px-4 py-2 text-sm">
                    <div className="flex justify-between gap-2">
                      <span className="font-medium">{r.item}</span>
                      <span className="tabular-nums">
                        {r.quantity.toLocaleString('en-IN')} {r.unit}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500">{r.reason}</div>
                  </li>
                ))}
              </ul>
            </Card>
            <Card title="Previous plans" padded={false}>
              <ul className="divide-y divide-slate-100">
                {plans.data?.plans.map((p) => (
                  <li key={p.id}>
                    <button onClick={() => setSelected(p.id)} className="flex w-full items-center justify-between px-4 py-2 text-left text-sm hover:bg-slate-50">
                      <span>{dateTime(p.createdAt)}</span>
                      <Badge>{p.status}</Badge>
                    </button>
                  </li>
                ))}
              </ul>
            </Card>
          </div>
        </div>
      )}
      {t.node}
    </div>
  )
}
