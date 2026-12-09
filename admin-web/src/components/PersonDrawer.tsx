import { X } from 'lucide-react'
import { useState } from 'react'

import { useAuth } from '../context/AuthContext'
import { useApi } from '../hooks/useApi'
import { api } from '../lib/api'
import { CONFIDENCE_META, dateTime, STATE_META, timeAgo, VULN_LABEL } from '../lib/format'
import type { Confidence, PersonState } from '../lib/types'
import { Badge, Button, ErrorNote, Select, Spinner, StateBadge } from './ui'

interface Timeline {
  person: {
    id: string
    fullName: string
    age: number | null
    gender: string | null
    phone: string | null
    idLast4: string | null
    relationship: string | null
    vulnerabilities: string[]
    state: PersonState
    statusText: string
    onboarded: boolean
    lastContactAt: string | null
    locationConfidence: Confidence
    priority: number
    householdCode: string
    address: string
    ward: string | null
    shelterName: string | null
    verifiedRelatives: number
    faceEnrolled: boolean
  }
  events: Array<{
    id: number
    fromState: PersonState | null
    toState: PersonState
    source: string
    actor: string | null
    note: string | null
    confidence: Confidence | null
    lat: number | null
    lng: number | null
    createdAt: string
  }>
  sos: Array<{ id: string; status: string; needCode: string; urgency: number; channel: string; createdAt: string }>
  checkins: Array<{ id: string; shelterName: string; method: string; confirmedBy: string; checkedInAt: string; checkedOutAt: string | null }>
}

const ALL_STATES = Object.keys(STATE_META) as PersonState[]

/** Full audit trail for one person (GET /api/persons/:id/timeline). */
export function PersonDrawer({ personId, onClose }: { personId: string | null; onClose: () => void }) {
  const { staff } = useAuth()
  const { data, error, loading, reload } = useApi<Timeline>(personId ? `/api/persons/${personId}/timeline` : null, ['persons'])
  const [target, setTarget] = useState<PersonState>('CONFIRMED_SAFE')
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  if (!personId) return null

  const transition = async (to: PersonState) => {
    setBusy(true)
    setActionError(null)
    try {
      if (to === 'CONFIRMED_SAFE') await api(`/api/persons/${personId}/confirm-safe`, { body: {} })
      else await api(`/api/persons/${personId}/state`, { body: { to, note: `Set by ${staff?.name}` } })
      await reload()
    } catch (err) {
      setActionError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-[1500] flex justify-end bg-slate-900/30" onMouseDown={onClose}>
      <aside className="h-full w-full max-w-md overflow-y-auto bg-white shadow-2xl" onMouseDown={(e) => e.stopPropagation()}>
        <div className="sticky top-0 flex items-center justify-between border-b border-slate-100 bg-white px-5 py-3">
          <h3 className="font-semibold">Person timeline</h3>
          <button onClick={onClose} className="rounded p-1 text-slate-400 hover:bg-slate-100" aria-label="Close">
            <X className="size-4" />
          </button>
        </div>
        {loading && <Spinner />}
        <div className="p-5">
          <ErrorNote error={error} />
        </div>
        {data && (
          <div className="space-y-5 px-5 pb-8">
            <div>
              <div className="text-xl font-semibold">{data.person.fullName}</div>
              <div className="text-sm text-slate-500">
                {[data.person.age != null && `${data.person.age} y`, data.person.gender, data.person.relationship].filter(Boolean).join(' · ')}
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                <StateBadge state={data.person.state} />
                <Badge>Priority {data.person.priority}</Badge>
                <Badge>{CONFIDENCE_META[data.person.locationConfidence].label}</Badge>
                {data.person.onboarded ? <Badge className="bg-emerald-50 text-emerald-700 ring-emerald-200">Onboarded</Badge> : <Badge className="bg-amber-50 text-amber-700 ring-amber-200">Not onboarded</Badge>}
                {data.person.faceEnrolled && <Badge>Face enrolled</Badge>}
              </div>
              <p className="mt-2 text-sm text-slate-700">“{data.person.statusText}”</p>
            </div>

            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
              <dt className="text-slate-500">Household</dt>
              <dd>{data.person.householdCode}</dd>
              <dt className="text-slate-500">Address</dt>
              <dd>{data.person.address}</dd>
              <dt className="text-slate-500">Phone</dt>
              <dd>{data.person.phone ?? '—'}</dd>
              <dt className="text-slate-500">ID (last 4)</dt>
              <dd>{data.person.idLast4 ? `•••• ${data.person.idLast4}` : '—'}</dd>
              <dt className="text-slate-500">Vulnerabilities</dt>
              <dd>{data.person.vulnerabilities.length ? data.person.vulnerabilities.map((v) => VULN_LABEL[v] ?? v).join(', ') : 'None'}</dd>
              <dt className="text-slate-500">Last contact</dt>
              <dd>{timeAgo(data.person.lastContactAt)}</dd>
              <dt className="text-slate-500">Verified relatives</dt>
              <dd>{data.person.verifiedRelatives}</dd>
            </dl>

            {staff?.role === 'ADMIN' && (
              <div className="rounded-lg bg-slate-50 p-3">
                <div className="mb-2 text-xs font-medium text-slate-600">Change state (the database enforces legal moves)</div>
                <div className="flex gap-2">
                  <Select value={target} onChange={(e) => setTarget(e.target.value as PersonState)}>
                    {ALL_STATES.map((s) => (
                      <option key={s} value={s}>
                        {STATE_META[s].label}
                      </option>
                    ))}
                  </Select>
                  <Button loading={busy} onClick={() => void transition(target)}>
                    Apply
                  </Button>
                </div>
                <div className="mt-2">
                  <ErrorNote error={actionError} />
                </div>
              </div>
            )}

            <div>
              <h4 className="mb-2 text-sm font-semibold">Event log ({data.events.length})</h4>
              <ol className="relative space-y-3 border-l border-slate-200 pl-4">
                {[...data.events].reverse().map((e) => (
                  <li key={e.id} className="text-sm">
                    <span className="absolute -left-1.5 mt-1 size-3 rounded-full border-2 border-white" style={{ background: STATE_META[e.toState].color }} />
                    <div className="flex flex-wrap items-center gap-1.5">
                      {e.fromState && <span className="text-slate-400">{STATE_META[e.fromState].label} →</span>}
                      <span className="font-medium">{STATE_META[e.toState].label}</span>
                      <Badge>{e.source}</Badge>
                    </div>
                    <div className="text-xs text-slate-500">
                      {dateTime(e.createdAt)}
                      {e.actor ? ` · ${e.actor}` : ''}
                      {e.confidence ? ` · ${CONFIDENCE_META[e.confidence].label}` : ''}
                    </div>
                    {e.note && <div className="text-xs text-slate-700">{e.note}</div>}
                  </li>
                ))}
              </ol>
            </div>

            {data.sos.length > 0 && (
              <div>
                <h4 className="mb-2 text-sm font-semibold">SOS reports</h4>
                <ul className="space-y-1 text-sm">
                  {data.sos.map((s) => (
                    <li key={s.id} className="flex justify-between">
                      <span>
                        {s.needCode} · urgency {s.urgency} · {s.channel}
                      </span>
                      <Badge>{s.status}</Badge>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {data.checkins.length > 0 && (
              <div>
                <h4 className="mb-2 text-sm font-semibold">Shelter check-ins</h4>
                <ul className="space-y-1 text-sm">
                  {data.checkins.map((c) => (
                    <li key={c.id}>
                      {c.shelterName} · {c.method} by {c.confirmedBy} · {dateTime(c.checkedInAt)}
                      {c.checkedOutAt ? ` → out ${dateTime(c.checkedOutAt)}` : ''}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </aside>
    </div>
  )
}
