import { CheckCircle2, XCircle } from 'lucide-react'

import { Badge, Card, Empty, Spinner } from '../components/ui'
import { useApi } from '../hooks/useApi'
import { dateTime } from '../lib/format'

interface Status {
  database: { ok: boolean }
  riskService: { url: string; ok: boolean; detail?: unknown }
  llm: { enabled: boolean; provider: string | null; model: string | null; lastError: string | null }
  sms: { provider: string }
  jobs: { enabled: boolean; silenceIntervalMs: number; riskIntervalMinutes: number }
}

function Ok({ ok }: { ok: boolean }) {
  return ok ? <CheckCircle2 className="size-4 text-emerald-600" /> : <XCircle className="size-4 text-red-500" />
}

export default function SystemPage() {
  const status = useApi<Status>('/api/system/status')
  const lookups = useApi<{ lookups: Array<{ id: number; requesterPhone: string; personName: string | null; allowed: boolean; reason: string; createdAt: string }> }>('/api/audit/family-lookups')
  const mesh = useApi<{ messages: Array<{ messageUuid: string; type: string; hopCount: number; originDevice: string; gatewayDevice: string; sosId: string | null; receivedAt: string }> }>('/api/mesh/messages', ['mesh_messages'])
  const s = status.data

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">System & audit</h1>
      <Card title="Services">
        {!s ? (
          <Spinner />
        ) : (
          <div className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
            <div className="flex items-center gap-2">
              <Ok ok={s.database.ok} /> PostgreSQL + PostGIS
            </div>
            <div className="flex items-center gap-2">
              <Ok ok={s.riskService.ok} /> Risk & optimizer service <span className="text-xs text-slate-400">{s.riskService.url}</span>
            </div>
            <div className="flex items-center gap-2">
              <Ok ok={s.llm.enabled && !s.llm.lastError} />
              LLM triage:{' '}
              {s.llm.enabled ? (
                <span>
                  {s.llm.provider} · {s.llm.model}
                </span>
              ) : (
                <span className="text-slate-500">off (rule-based fallback). Set LLM_API_KEY.</span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Ok ok /> SMS provider: {s.sms.provider}
            </div>
            <div className="text-slate-600 sm:col-span-2">
              Jobs {s.jobs.enabled ? 'on' : 'off'}: silence check every {s.jobs.silenceIntervalMs / 1000}s, risk every {s.jobs.riskIntervalMinutes} min, biometric purge hourly
            </div>
            {s.llm.lastError && <div className="text-xs text-red-600 sm:col-span-2">LLM error: {s.llm.lastError}</div>}
          </div>
        )}
      </Card>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card title="Family lookup audit log" padded={false}>
          {lookups.data?.lookups.length === 0 && (
            <div className="p-4">
              <Empty>No family lookups yet.</Empty>
            </div>
          )}
          <ul className="max-h-[32rem] divide-y divide-slate-100 overflow-y-auto">
            {lookups.data?.lookups.map((l) => (
              <li key={l.id} className="flex items-center gap-2 px-4 py-2 text-sm">
                <Badge className={l.allowed ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-red-50 text-red-700 ring-red-200'}>{l.allowed ? 'Allowed' : 'Refused'}</Badge>
                <span className="font-mono text-xs">{l.requesterPhone}</span>
                <span className="text-slate-500">→ {l.personName ?? 'unknown person'}</span>
                <span className="ml-auto text-xs text-slate-400">
                  {l.reason} · {dateTime(l.createdAt)}
                </span>
              </li>
            ))}
          </ul>
        </Card>
        <Card title="Mesh messages received" padded={false}>
          {mesh.data?.messages.length === 0 && (
            <div className="p-4">
              <Empty>No mesh traffic yet. Try the mesh simulator.</Empty>
            </div>
          )}
          <ul className="max-h-[32rem] divide-y divide-slate-100 overflow-y-auto">
            {mesh.data?.messages.map((m) => (
              <li key={m.messageUuid} className="flex items-center gap-2 px-4 py-2 text-sm">
                <Badge>{m.type}</Badge>
                <span className="font-mono text-xs">{m.messageUuid.slice(0, 8)}</span>
                <span className="text-slate-500">
                  {m.originDevice} → {m.gatewayDevice} · {m.hopCount} hops
                </span>
                <span className="ml-auto text-xs text-slate-400">{dateTime(m.receivedAt)}</span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  )
}
