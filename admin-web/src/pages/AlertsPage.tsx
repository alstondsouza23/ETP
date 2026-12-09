import { Megaphone, Siren } from 'lucide-react'
import { useState } from 'react'

import { Badge, Button, Card, ConfirmButton, Empty, ErrorNote, Field, Input, Select, Spinner, Textarea, TierBadge, useToast } from '../components/ui'
import { useApi } from '../hooks/useApi'
import { api } from '../lib/api'
import { dateTime } from '../lib/format'
import type { Alert, FeatureCollection, Tier, ZoneProps } from '../lib/types'

const STATUS_TONE: Record<string, string> = {
  SENT: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  PENDING_APPROVAL: 'bg-red-50 text-red-700 ring-red-200',
  REJECTED: 'bg-slate-100 text-slate-600 ring-slate-300',
  STANDBY: 'bg-sky-50 text-sky-700 ring-sky-200',
}

export default function AlertsPage() {
  const t = useToast()
  const alerts = useApi<{ alerts: Alert[] }>('/api/alerts', ['alerts'], 200)
  const zones = useApi<FeatureCollection<ZoneProps>>('/api/zones')
  const [form, setForm] = useState({ zoneIds: [] as string[], tier: 'ORANGE' as Tier, title: '', message: '', reason: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const pending = alerts.data?.alerts.filter((a) => a.status === 'PENDING_APPROVAL') ?? []
  const history = alerts.data?.alerts.filter((a) => a.status !== 'PENDING_APPROVAL') ?? []

  const decide = async (a: Alert, action: 'approve' | 'reject') => {
    try {
      const r = await api<{ alert: Alert }>(`/api/alerts/${a.id}/${action}`, { body: {} })
      t.toast(action === 'approve' ? `Sent to ${r.alert.recipientsCount ?? 0} phones in ${a.zoneName ?? 'all zones'}` : 'Alert rejected; citizens were not notified')
    } catch (err) {
      t.error(err)
    }
  }

  const send = async () => {
    setBusy(true)
    setError(null)
    try {
      const r = await api<{ alerts: Alert[] }>('/api/alerts', { body: form })
      t.toast(`Sent ${r.alerts.length} alert(s)`)
      setForm({ zoneIds: [], tier: 'ORANGE', title: '', message: '', reason: '' })
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold">Alerts</h1>
        <p className="text-sm text-slate-500">
          Green/Yellow notify coordinators on standby. Orange sends a citizen advisory. Red evacuation alerts go out only after a coordinator approves them, to avoid false-alarm panic. Every alert states its reason.
        </p>
      </div>

      {alerts.loading && !alerts.data && <Spinner />}
      {pending.length > 0 && (
        <div className="space-y-3">
          {pending.map((a) => (
            <div key={a.id} className="rounded-xl border-2 border-red-300 bg-red-50 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <Siren className="size-5 text-red-600" />
                <span className="font-semibold text-red-900">{a.title}</span>
                <TierBadge tier={a.tier} />
                <span className="ml-auto text-xs text-red-800">{dateTime(a.createdAt)}</span>
              </div>
              <p className="mt-2 text-sm text-red-900">{a.message}</p>
              <p className="mt-1 text-sm">
                <b>Why:</b> {a.reason}
              </p>
              <div className="mt-3 flex gap-2">
                <ConfirmButton variant="danger" confirmLabel="Yes, send evacuation alert" onConfirm={() => decide(a, 'approve')}>
                  Approve & send
                </ConfirmButton>
                <Button variant="secondary" onClick={() => void decide(a, 'reject')}>
                  Reject (false alarm)
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="grid gap-4 xl:grid-cols-3">
        <Card title="Alert history" padded={false} className="xl:col-span-2">
          {history.length === 0 && (
            <div className="p-4">
              <Empty>No alerts yet. Run a risk assessment on the Zones & risk page.</Empty>
            </div>
          )}
          <ul className="divide-y divide-slate-100">
            {history.map((a) => (
              <li key={a.id} className="px-4 py-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <TierBadge tier={a.tier} />
                  <span className="font-medium">{a.title}</span>
                  <Badge className={STATUS_TONE[a.status]}>{a.status.replace('_', ' ')}</Badge>
                  <Badge>{a.audience === 'CITIZENS' ? 'Citizens' : 'Coordinators'}</Badge>
                  <span className="ml-auto text-xs text-slate-500">{dateTime(a.sentAt ?? a.createdAt)}</span>
                </div>
                <div className="mt-1 text-slate-600">{a.message}</div>
                <div className="mt-0.5 text-xs text-slate-500">
                  Why: {a.reason}
                  {a.recipientsCount != null && ` · ${a.recipientsCount} phones`}
                  {a.approvedBy && ` · ${a.status === 'REJECTED' ? 'rejected' : 'approved'} by ${a.approvedBy}`}
                  {a.createdBy && ` · source ${a.createdBy}`}
                </div>
              </li>
            ))}
          </ul>
        </Card>

        <Card
          title={
            <span className="flex items-center gap-1.5">
              <Megaphone className="size-4" /> Send a manual alert
            </span>
          }
        >
          <div className="space-y-3">
            <Field label="Zones (none selected = everyone)">
              <div className="space-y-1">
                {zones.data?.features.map((z) => (
                  <label key={z.id} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={form.zoneIds.includes(z.id)}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, zoneIds: e.target.checked ? [...f.zoneIds, z.id] : f.zoneIds.filter((x) => x !== z.id) }))
                      }
                    />
                    {z.properties.name}
                  </label>
                ))}
              </div>
            </Field>
            <Field label="Tier">
              <Select value={form.tier} onChange={(e) => setForm({ ...form, tier: e.target.value as Tier })}>
                {(['GREEN', 'YELLOW', 'ORANGE', 'RED'] as Tier[]).map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </Select>
            </Field>
            <Field label="Title">
              <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Move to higher ground now" />
            </Field>
            <Field label="Message">
              <Textarea rows={3} value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} />
            </Field>
            <Field label="Reason (shown to citizens)">
              <Input value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder="Bund breach reported at 14:10" />
            </Field>
            <ErrorNote error={error} />
            <Button onClick={() => void send()} loading={busy} disabled={!form.title || !form.message || !form.reason} className="w-full">
              Send now
            </Button>
          </div>
        </Card>
      </div>
      {t.node}
    </div>
  )
}
