import { Database, FileUp } from 'lucide-react'
import { useState } from 'react'

import { Badge, Button, Card, Empty, ErrorNote, Input, Spinner, StateBadge, useToast } from '../components/ui'
import { useApi } from '../hooks/useApi'
import { api } from '../lib/api'
import { VULN_LABEL } from '../lib/format'
import type { PersonState } from '../lib/types'

interface ImportSummary {
  rows: number
  households: { created: number; updated: number }
  persons: { created: number; updated: number }
  withoutLocation: number
  linkedExistingUsers: number
  zoneAssignments: Array<{ zoneId: string; zoneName: string; households: number; persons: number }>
  errors: Array<{ row: number; householdCode?: string; message: string }>
}

interface Stats {
  stats: { households: number; persons: number; onboarded: number; notOnboarded: number; vulnerable: number; withoutPhone: number; householdsWithoutLocation: number; selfReportedHouseholds: number }
  byZone: Array<{ id: string; name: string; hazardType: string; households: number; persons: number; onboarded: number; notOnboarded: number }>
  vulnerabilities: Array<{ flag: string; count: number }>
}

interface Household {
  id: string
  householdCode: string
  address: string
  ward: string | null
  source: string
  verified: boolean
  lat: number | null
  zones: Array<{ id: string; name: string }>
  persons: Array<{ id: string; fullName: string; age: number | null; gender: string | null; phone: string | null; idLast4: string | null; relationship: string | null; vulnerabilities: string[]; state: PersonState; onboarded: boolean }> | null
}

export default function RegistryPage() {
  const t = useToast()
  const stats = useApi<Stats>('/api/registry/stats', ['persons'])
  const [q, setQ] = useState('')
  const [notOnboarded, setNotOnboarded] = useState(false)
  const households = useApi<{ households: Household[] }>(`/api/registry/households?q=${encodeURIComponent(q)}&notOnboarded=${notOnboarded}`, ['persons'])
  const [summary, setSummary] = useState<ImportSummary | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const runImport = async (fn: () => Promise<{ summary: ImportSummary }>) => {
    setBusy(true)
    setError(null)
    try {
      const r = await fn()
      setSummary(r.summary)
      t.toast(`Imported ${r.summary.rows} rows`)
      await Promise.all([stats.reload(), households.reload()])
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const s = stats.data?.stats
  const pct = s && s.persons ? Math.round((s.onboarded / s.persons) * 100) : 0

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold">Person Registry</h1>
        <p className="text-sm text-slate-500">
          The panchayat household list is the spine of the system. Households are matched to hazard zones by point-in-polygon. Only the last 4 digits of any ID are stored.
        </p>
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Card title="Import panchayat CSV">
          <div className="space-y-3">
            <p className="text-xs text-slate-500">
              Columns: household_code, address, ward, village, district, state, pin_code, lat, lng, full_name, age, gender, phone, id_number, relationship, vulnerabilities (separated by ;). Re-importing updates existing records.
            </p>
            <label className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border-2 border-dashed border-slate-300 p-5 text-sm text-slate-600 hover:border-slate-400 hover:bg-slate-50">
              <FileUp className="size-5" /> Choose CSV file
              <input
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0]
                  e.target.value = ''
                  if (!file) return
                  const text = await file.text()
                  await runImport(() => api('/api/admin/import/households', { text, contentType: 'text/csv' }))
                }}
              />
            </label>
            <Button variant="secondary" className="w-full" loading={busy} onClick={() => void runImport(() => api('/api/admin/import/demo', { body: {} }))}>
              <Database className="size-4" /> Load demo registry (24 people, 8 households)
            </Button>
            <ErrorNote error={error} />
            {summary && (
              <div className="space-y-1 rounded-lg bg-slate-50 p-3 text-sm">
                <div>
                  Households: <b>{summary.households.created}</b> new, {summary.households.updated} updated
                </div>
                <div>
                  People: <b>{summary.persons.created}</b> new, {summary.persons.updated} updated
                </div>
                {summary.zoneAssignments.map((z) => (
                  <div key={z.zoneId} className="text-slate-600">
                    → {z.zoneName}: {z.households} households, {z.persons} people
                  </div>
                ))}
                {summary.withoutLocation > 0 && <div className="text-amber-700">{summary.withoutLocation} households have no coordinates</div>}
                {summary.linkedExistingUsers > 0 && <div className="text-emerald-700">{summary.linkedExistingUsers} existing app users linked</div>}
                {summary.errors.map((er) => (
                  <div key={`${er.row}-${er.message}`} className="text-red-700">
                    Row {er.row}
                    {er.householdCode ? ` (${er.householdCode})` : ''}: {er.message}
                  </div>
                ))}
              </div>
            )}
          </div>
        </Card>

        <Card title="Registered vs onboarded" className="xl:col-span-2">
          {!s ? (
            <Spinner />
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div>
                  <div className="text-2xl font-bold">{s.persons}</div>
                  <div className="text-xs text-slate-500">people in {s.households} households</div>
                </div>
                <div>
                  <div className="text-2xl font-bold text-emerald-600">{s.onboarded}</div>
                  <div className="text-xs text-slate-500">claimed their profile (OTP)</div>
                </div>
                <div>
                  <div className="text-2xl font-bold text-amber-600">{s.notOnboarded}</div>
                  <div className="text-xs text-slate-500">need door-to-door follow-up</div>
                </div>
                <div>
                  <div className="text-2xl font-bold text-rose-600">{s.vulnerable}</div>
                  <div className="text-xs text-slate-500">with vulnerability flags</div>
                </div>
              </div>
              <div>
                <div className="h-2.5 overflow-hidden rounded-full bg-amber-100">
                  <div className="h-full bg-emerald-500" style={{ width: `${pct}%` }} />
                </div>
                <div className="mt-1 text-xs text-slate-500">{pct}% onboarded</div>
              </div>
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-slate-500 uppercase">
                  <tr>
                    <th className="py-1">Zone</th>
                    <th>Households</th>
                    <th>People</th>
                    <th>Onboarded</th>
                    <th>Not onboarded</th>
                  </tr>
                </thead>
                <tbody>
                  {stats.data?.byZone.map((z) => (
                    <tr key={z.id} className="border-t border-slate-100">
                      <td className="py-1.5">{z.name}</td>
                      <td>{z.households}</td>
                      <td>{z.persons}</td>
                      <td className="text-emerald-700">{z.onboarded}</td>
                      <td className="text-amber-700">{z.notOnboarded}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="flex flex-wrap gap-1.5">
                {stats.data?.vulnerabilities.map((v) => (
                  <Badge key={v.flag} className="bg-rose-50 text-rose-700 ring-rose-200">
                    {VULN_LABEL[v.flag] ?? v.flag}: {v.count}
                  </Badge>
                ))}
              </div>
            </div>
          )}
        </Card>
      </div>

      <Card
        title={`Households (${households.data?.households.length ?? 0})`}
        actions={
          <div className="flex items-center gap-2">
            <label className="flex items-center gap-1.5 text-xs">
              <input type="checkbox" checked={notOnboarded} onChange={(e) => setNotOnboarded(e.target.checked)} /> Not onboarded only
            </label>
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, phone, code…" className="w-56 py-1.5" />
          </div>
        }
        padded={false}
      >
        {households.loading && !households.data && <Spinner />}
        {households.data?.households.length === 0 && (
          <div className="p-4">
            <Empty>No households. Import the panchayat CSV above.</Empty>
          </div>
        )}
        <div className="divide-y divide-slate-100">
          {households.data?.households.map((h) => (
            <details key={h.id} className="group px-4 py-2.5">
              <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 text-sm">
                <span className="font-mono text-xs font-semibold">{h.householdCode}</span>
                <span className="min-w-0 flex-1 truncate text-slate-700">{h.address}</span>
                {h.zones.map((z) => (
                  <Badge key={z.id}>{z.name}</Badge>
                ))}
                {h.zones.length === 0 && <Badge className="bg-slate-50 text-slate-500 ring-slate-200">No hazard zone</Badge>}
                <Badge className={h.source === 'PANCHAYAT' ? 'bg-sky-50 text-sky-700 ring-sky-200' : 'bg-violet-50 text-violet-700 ring-violet-200'}>
                  {h.source === 'PANCHAYAT' ? 'Panchayat' : 'Self-reported'}
                </Badge>
                <span className="text-xs text-slate-500">{h.persons?.length ?? 0} people</span>
              </summary>
              <table className="mt-2 w-full text-sm">
                <tbody>
                  {(h.persons ?? []).map((p) => (
                    <tr key={p.id} className="border-t border-slate-50">
                      <td className="py-1.5 pr-2">
                        {p.fullName} <span className="text-slate-400">{p.relationship}</span>
                      </td>
                      <td className="pr-2 text-slate-600">
                        {p.age ?? '—'} {p.gender ?? ''}
                      </td>
                      <td className="pr-2 text-slate-600">{p.phone ?? 'no phone'}</td>
                      <td className="pr-2 text-slate-600">{p.idLast4 ? `ID ••${p.idLast4}` : ''}</td>
                      <td className="pr-2">
                        {p.vulnerabilities.map((v) => (
                          <Badge key={v} className="mr-1 bg-rose-50 text-rose-700 ring-rose-200">
                            {VULN_LABEL[v] ?? v}
                          </Badge>
                        ))}
                      </td>
                      <td className="pr-2">{p.onboarded ? <Badge className="bg-emerald-50 text-emerald-700 ring-emerald-200">Onboarded</Badge> : <Badge className="bg-amber-50 text-amber-700 ring-amber-200">Not onboarded</Badge>}</td>
                      <td>
                        <StateBadge state={p.state} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          ))}
        </div>
      </Card>
      {t.node}
    </div>
  )
}
