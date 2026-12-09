import { Play, Plus, Square } from 'lucide-react'
import { useState } from 'react'

import { Badge, Button, Card, ConfirmButton, Empty, ErrorNote, Field, Input, Modal, Select, Textarea, useToast } from '../components/ui'
import { useIncident } from '../context/IncidentContext'
import { useApi } from '../hooks/useApi'
import { api } from '../lib/api'
import { dateTime } from '../lib/format'
import type { FeatureCollection, Hazard, Incident, ZoneProps } from '../lib/types'

export default function IncidentsPage() {
  const { incidents, setIncidentId, reload } = useIncident()
  const zones = useApi<FeatureCollection<ZoneProps>>('/api/zones', ['zones'])
  const t = useToast()
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState({ name: '', hazardType: 'FLOOD' as Hazard, description: '', zoneIds: [] as string[], silenceMinutes: 15 })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const create = async () => {
    setBusy(true)
    setError(null)
    try {
      const r = await api<{ incident: Incident }>('/api/incidents', { body: { ...form, description: form.description || undefined } })
      await reload()
      setIncidentId(r.incident.id)
      setOpen(false)
      setForm({ name: '', hazardType: 'FLOOD', description: '', zoneIds: [], silenceMinutes: 15 })
      t.toast('Incident drafted. Activate it when the disaster hits.')
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const activate = async (i: Incident) => {
    try {
      const r = await api<{ movedToAtRisk: number }>(`/api/incidents/${i.id}/activate`, { body: {} })
      setIncidentId(i.id)
      await reload()
      t.toast(`${r.movedToAtRisk} people moved to AT_RISK`)
    } catch (err) {
      t.error(err)
    }
  }

  const close = async (i: Incident) => {
    try {
      const r = await api<{ resetToRegistered: number }>(`/api/incidents/${i.id}/close`, { body: {} })
      await reload()
      t.toast(`Incident closed; ${r.resetToRegistered} people reset to Registered`)
    } catch (err) {
      t.error(err)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">Incidents</h1>
          <p className="text-sm text-slate-500">
            Activating an incident moves everyone in its zones to AT_RISK. People silent for longer than the window become UNKNOWN. Closing resets everyone to REGISTERED and keeps the full audit trail.
          </p>
        </div>
        <Button onClick={() => setOpen(true)}>
          <Plus className="size-4" /> New incident
        </Button>
      </div>

      {incidents.length === 0 && <Empty>No incidents yet.</Empty>}
      <div className="grid gap-3 lg:grid-cols-2">
        {incidents.map((i) => (
          <Card
            key={i.id}
            title={
              <span className="flex items-center gap-2">
                {i.name}
                <Badge className={i.status === 'ACTIVE' ? 'bg-red-50 text-red-700 ring-red-200' : i.status === 'DRAFT' ? 'bg-amber-50 text-amber-700 ring-amber-200' : undefined}>
                  {i.status}
                </Badge>
              </span>
            }
            actions={
              <>
                {i.status === 'DRAFT' && (
                  <ConfirmButton size="sm" variant="danger" confirmLabel={`Activate: ${i.headcount.total} people → AT RISK`} onConfirm={() => activate(i)}>
                    <Play className="size-3.5" /> Activate
                  </ConfirmButton>
                )}
                {i.status === 'ACTIVE' && (
                  <ConfirmButton size="sm" variant="secondary" confirmLabel="Close incident" onConfirm={() => close(i)}>
                    <Square className="size-3.5" /> Close
                  </ConfirmButton>
                )}
              </>
            }
          >
            <div className="grid grid-cols-2 gap-2 text-sm">
              <div className="text-slate-500">Hazard</div>
              <div>{i.hazardType}</div>
              <div className="text-slate-500">Zones</div>
              <div>{i.zones.map((z) => z.name).join(', ')}</div>
              <div className="text-slate-500">Silence window</div>
              <div>{i.silenceMinutes} min</div>
              <div className="text-slate-500">People</div>
              <div>
                {i.headcount.total} total · <b className="text-red-600">{i.headcount.unaccounted} unaccounted</b>
              </div>
              <div className="text-slate-500">Activated</div>
              <div>{dateTime(i.activatedAt)}</div>
              {i.closedAt && (
                <>
                  <div className="text-slate-500">Closed</div>
                  <div>{dateTime(i.closedAt)}</div>
                </>
              )}
            </div>
            {i.description && <p className="mt-2 text-sm text-slate-600">{i.description}</p>}
          </Card>
        ))}
      </div>

      <Modal open={open} onClose={() => setOpen(false)} title="New incident">
        <div className="space-y-3">
          <Field label="Name">
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Koramangala urban flood" />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Hazard">
              <Select value={form.hazardType} onChange={(e) => setForm({ ...form, hazardType: e.target.value as Hazard })}>
                <option>FLOOD</option>
                <option>LANDSLIDE</option>
                <option>CYCLONE</option>
              </Select>
            </Field>
            <Field label="Silence window (min)">
              <Input type="number" min={1} value={form.silenceMinutes} onChange={(e) => setForm({ ...form, silenceMinutes: Number(e.target.value) || 15 })} />
            </Field>
          </div>
          <Field label="Affected zones">
            <div className="space-y-1">
              {zones.data?.features.map((z) => (
                <label key={z.id} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={form.zoneIds.includes(z.id)}
                    onChange={(e) => setForm((f) => ({ ...f, zoneIds: e.target.checked ? [...f.zoneIds, z.id] : f.zoneIds.filter((x) => x !== z.id) }))}
                  />
                  {z.properties.name} <span className="text-slate-400">({z.properties.persons} people)</span>
                </label>
              ))}
            </div>
          </Field>
          <Field label="Description">
            <Textarea rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </Field>
          <ErrorNote error={error} />
          <Button className="w-full" onClick={() => void create()} loading={busy} disabled={!form.name || form.zoneIds.length === 0}>
            Create draft incident
          </Button>
        </div>
      </Modal>
      {t.node}
    </div>
  )
}
