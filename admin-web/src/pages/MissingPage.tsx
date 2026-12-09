import { useRef, useState } from 'react'

import { Camera, type CameraHandle } from '../components/Camera'
import { Badge, Button, Card, Empty, ErrorNote, Field, Input, Spinner, StateBadge, Textarea, useToast } from '../components/ui'
import { useApi } from '../hooks/useApi'
import { api } from '../lib/api'
import { computeDescriptor } from '../lib/face'
import { cx, dateTime } from '../lib/format'
import type { FaceCandidate, PersonState } from '../lib/types'

interface Report {
  id: string
  reporterName: string | null
  reporterPhone: string
  missingName: string
  description: string | null
  status: 'OPEN' | 'MATCHED' | 'CLOSED'
  matchedName: string | null
  matchedState: PersonState | null
  hasEmbedding: boolean
  createdAt: string
}

export default function MissingPage() {
  const t = useToast()
  const cam = useRef<CameraHandle>(null)
  const reports = useApi<{ reports: Report[] }>('/api/missing-reports', ['persons'])
  const [form, setForm] = useState({ reporterName: '', reporterPhone: '', missingName: '', description: '' })
  const [consent, setConsent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<{ id: string; candidates: FaceCandidate[] } | null>(null)

  const submit = async () => {
    setError(null)
    setBusy(true)
    try {
      let embedding: number[] | undefined
      const frame = cam.current?.frame()
      if (frame) {
        if (!consent) throw new Error('Tick the consent box to process the photo.')
        const face = await computeDescriptor(frame)
        if (!face) throw new Error('No face found in the photo.')
        embedding = face.descriptor
      }
      const r = await api<{ id: string; candidates: FaceCandidate[] }>('/api/missing-reports', {
        body: { ...form, reporterName: form.reporterName || undefined, description: form.description || undefined, embedding, consent },
      })
      setResult(r)
      t.toast(embedding ? `Report filed; ${r.candidates.filter((c) => c.isMatch).length} likely match(es)` : 'Report filed (no photo)')
      await reports.reload()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const resolve = async (id: string, matchedPersonId: string | null, status: 'MATCHED' | 'CLOSED') => {
    try {
      await api(`/api/missing-reports/${id}/resolve`, { body: { matchedPersonId, status } })
      t.toast(status === 'MATCHED' ? 'Marked as found. The family can be told.' : 'Report closed')
      setResult(null)
      await reports.reload()
    } catch (err) {
      t.error(err)
    }
  }

  const rematch = async (id: string) => {
    try {
      const r = await api<{ candidates: FaceCandidate[] }>(`/api/missing-reports/${id}/rematch`, { body: {} })
      setResult({ id, candidates: r.candidates })
    } catch (err) {
      t.error(err)
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold">Missing persons desk</h1>
        <p className="text-sm text-slate-500">
          A family brings a photo. It is turned into an embedding here (the photo is never uploaded) and matched against faces enrolled at shelters. A human confirms every match.
        </p>
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <Card title="New report">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Reporter name">
              <Input value={form.reporterName} onChange={(e) => setForm({ ...form, reporterName: e.target.value })} />
            </Field>
            <Field label="Reporter phone *">
              <Input value={form.reporterPhone} onChange={(e) => setForm({ ...form, reporterPhone: e.target.value })} placeholder="98xxxxxxxx" />
            </Field>
            <Field label="Missing person's name *">
              <Input value={form.missingName} onChange={(e) => setForm({ ...form, missingName: e.target.value })} />
            </Field>
            <Field label="Description">
              <Textarea rows={1} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Clothes, last seen…" />
            </Field>
          </div>
          <div className="mt-3">
            <Camera ref={cam} height={220} />
          </div>
          <label className="mt-3 flex items-start gap-2 text-sm">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-1" />
            <span>The family consents to processing this photo for matching. Only the embedding is kept, and it is deleted after 30 days.</span>
          </label>
          <div className="mt-3 flex items-center gap-2">
            <Button onClick={() => void submit()} loading={busy} disabled={!form.reporterPhone || !form.missingName}>
              File report & match
            </Button>
          </div>
          <div className="mt-2">
            <ErrorNote error={error} />
          </div>

          {result && (
            <div className="mt-4">
              <div className="mb-2 text-sm font-semibold">Candidates</div>
              {result.candidates.length === 0 ? (
                <Empty>No enrolled faces to compare against yet.</Empty>
              ) : (
                <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                  {result.candidates.map((c) => (
                    <li key={c.personId} className={cx('flex items-center gap-2 px-3 py-2 text-sm', c.isMatch && 'bg-emerald-50')}>
                      <div className="flex-1">
                        <div className="font-medium">{c.fullName}</div>
                        <div className="text-xs text-slate-500">
                          {c.householdCode} · distance {c.distance.toFixed(3)} {c.isMatch ? '· likely match' : ''}
                        </div>
                      </div>
                      <StateBadge state={c.state} />
                      <Button size="sm" variant={c.isMatch ? 'success' : 'secondary'} onClick={() => void resolve(result.id, c.personId, 'MATCHED')}>
                        Confirm match
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </Card>

        <Card title="Reports" padded={false}>
          {reports.loading && !reports.data && <Spinner />}
          {reports.data?.reports.length === 0 && (
            <div className="p-4">
              <Empty>No missing-person reports.</Empty>
            </div>
          )}
          <ul className="divide-y divide-slate-100">
            {reports.data?.reports.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2 px-4 py-3 text-sm">
                <div className="min-w-0 flex-1">
                  <div className="font-medium">{r.missingName}</div>
                  <div className="text-xs text-slate-500">
                    Reported by {r.reporterName ?? r.reporterPhone} · {dateTime(r.createdAt)}
                    {r.description ? ` · ${r.description}` : ''}
                  </div>
                  {r.matchedName && (
                    <div className="mt-1 flex items-center gap-1 text-xs">
                      Found: <b>{r.matchedName}</b> {r.matchedState && <StateBadge state={r.matchedState} />}
                    </div>
                  )}
                </div>
                <Badge className={r.status === 'MATCHED' ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : r.status === 'OPEN' ? 'bg-amber-50 text-amber-700 ring-amber-200' : undefined}>
                  {r.status}
                </Badge>
                {r.status === 'OPEN' && r.hasEmbedding && (
                  <Button size="sm" variant="secondary" onClick={() => void rematch(r.id)}>
                    Re-match
                  </Button>
                )}
                {r.status === 'OPEN' && (
                  <Button size="sm" variant="ghost" onClick={() => void resolve(r.id, null, 'CLOSED')}>
                    Close
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </Card>
      </div>
      {t.node}
    </div>
  )
}
