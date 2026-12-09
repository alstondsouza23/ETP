import { HeartPulse, QrCode, ScanFace, Snowflake, Truck, UserCheck, UserSearch } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'

import { Camera, type CameraHandle } from '../components/Camera'
import { PersonSearch } from '../components/PersonSearch'
import { Badge, Button, Card, ConfirmButton, Empty, ErrorNote, Spinner, StateBadge, useToast } from '../components/ui'
import { useAuth } from '../context/AuthContext'
import { useApi } from '../hooks/useApi'
import { api } from '../lib/api'
import { computeDescriptor } from '../lib/face'
import { clock, cx, VULN_LABEL } from '../lib/format'
import type { FaceCandidate, PersonState, SearchPerson, Shelter } from '../lib/types'

interface Checkin {
  id: string
  personId: string
  fullName: string
  age: number | null
  vulnerabilities: string[]
  state: PersonState
  householdCode: string
  method: string
  confirmedBy: string
  matchDistance: number | null
  checkedInAt: string
}

type Mode = 'FACE' | 'QR' | 'MANUAL' | 'ENROL'

function OccupancyBar({ s }: { s: Shelter }) {
  const pct = Math.min(100, Math.round((s.occupancy / s.capacity) * 100))
  return (
    <div>
      <div className="flex justify-between text-xs text-slate-500">
        <span>
          {s.occupancy} / {s.capacity}
        </span>
        <span>{s.available} free</span>
      </div>
      <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100">
        <div className={cx('h-full rounded-full transition-all duration-700', pct >= 100 ? 'bg-red-500' : pct >= 80 ? 'bg-amber-500' : 'bg-emerald-500')} style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

export default function SheltersPage() {
  const { staff } = useAuth()
  const t = useToast()
  const shelters = useApi<{ shelters: Shelter[] }>('/api/shelters', ['shelter_checkins', 'shelters'], 250)
  const [selectedId, setSelectedId] = useState<string | null>(staff?.shelterId ?? null)
  useEffect(() => {
    if (!selectedId && shelters.data?.shelters.length) setSelectedId(shelters.data.shelters[0]!.id)
  }, [shelters.data, selectedId])
  const shelter = shelters.data?.shelters.find((s) => s.id === selectedId) ?? null
  const checkins = useApi<{ checkins: Checkin[] }>(selectedId ? `/api/shelters/${selectedId}/checkins` : null, ['shelter_checkins', 'persons'], 250)
  const canManage = staff?.role === 'ADMIN' || staff?.shelterId === selectedId

  const [mode, setMode] = useState<Mode>('FACE')
  const cam = useRef<CameraHandle>(null)
  const [candidates, setCandidates] = useState<FaceCandidate[] | null>(null)
  const [lastDistance, setLastDistance] = useState<number | null>(null)
  const [qrPerson, setQrPerson] = useState<SearchPerson | null>(null)
  const [enrolPerson, setEnrolPerson] = useState<SearchPerson | null>(null)
  const [consent, setConsent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [deskError, setDeskError] = useState<string | null>(null)

  const checkIn = async (personId: string, method: 'FACE' | 'QR' | 'MANUAL', matchDistance?: number) => {
    if (!selectedId) return
    try {
      const r = await api<{ alreadyCheckedIn: boolean; transferredFrom: string | null }>(`/api/shelters/${selectedId}/checkin`, {
        body: { personId, method, ...(matchDistance != null ? { matchDistance } : {}) },
      })
      t.toast(r.alreadyCheckedIn ? 'Already checked in here' : r.transferredFrom ? 'Checked in (transferred from another shelter)' : 'Checked in')
      setCandidates(null)
      setQrPerson(null)
    } catch (err) {
      t.error(err)
    }
  }

  const identify = async () => {
    setDeskError(null)
    setCandidates(null)
    const frame = cam.current?.frame()
    if (!frame) return setDeskError('Start the camera or upload a photo first.')
    setBusy(true)
    try {
      const face = await computeDescriptor(frame)
      if (!face) return setDeskError('No face found. Ask the person to face the camera in good light.')
      const r = await api<{ candidates: FaceCandidate[] }>('/api/face/match', { body: { embedding: face.descriptor } })
      setCandidates(r.candidates)
      setLastDistance(r.candidates[0]?.distance ?? null)
    } catch (err) {
      setDeskError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const enrol = async () => {
    setDeskError(null)
    if (!enrolPerson) return setDeskError('Pick the person to enrol first.')
    if (!consent) return setDeskError('Consent is required before storing a face embedding.')
    const frame = cam.current?.frame()
    if (!frame) return setDeskError('Start the camera or upload a photo first.')
    setBusy(true)
    try {
      const face = await computeDescriptor(frame)
      if (!face) return setDeskError('No face found in the frame.')
      const r = await api<{ deleteAfter: string }>('/api/face/enrol', { body: { personId: enrolPerson.id, embedding: face.descriptor, consent: true } })
      t.toast(`Enrolled ${enrolPerson.fullName}. Embedding auto-deletes on ${new Date(r.deleteAfter).toLocaleDateString('en-IN')}.`)
      setEnrolPerson(null)
      setConsent(false)
    } catch (err) {
      setDeskError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const onQr = useCallback(async (text: string) => {
    const m = text.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i)
    if (!m) return
    try {
      const r = await api<{ people: SearchPerson[] }>(`/api/persons?q=${encodeURIComponent(m[1]!)}`)
      setQrPerson(r.people[0] ?? null)
    } catch {
      /* ignore */
    }
  }, [])

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold">Shelters</h1>
        <p className="text-sm text-slate-500">Check-in by face, QR or manual ID, always confirmed by staff. Checking in moves a person to “In shelter”.</p>
      </div>

      {shelters.loading && !shelters.data && <Spinner />}
      <div className="grid gap-3 md:grid-cols-3">
        {shelters.data?.shelters.map((s) => (
          <button
            key={s.id}
            onClick={() => setSelectedId(s.id)}
            className={cx('rounded-xl border bg-white p-4 text-left shadow-sm transition', s.id === selectedId ? 'border-slate-900 ring-2 ring-slate-900' : 'border-slate-200 hover:border-slate-400')}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="font-semibold">{s.name}</div>
              <Badge className={s.status === 'FULL' ? 'bg-red-50 text-red-700 ring-red-200' : undefined}>{s.status}</Badge>
            </div>
            <div className="mt-1 text-xs text-slate-500">{s.address}</div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {s.hasMedic && (
                <Badge className="bg-rose-50 text-rose-700 ring-rose-200">
                  <HeartPulse className="size-3" /> Medic
                </Badge>
              )}
              {s.hasColdStorage && (
                <Badge className="bg-sky-50 text-sky-700 ring-sky-200">
                  <Snowflake className="size-3" /> Cold storage
                </Badge>
              )}
              <Badge>
                <Truck className="size-3" /> {s.roadAccess ? 'Road access' : 'No road access'}
              </Badge>
            </div>
            <div className="mt-3">
              <OccupancyBar s={s} />
            </div>
          </button>
        ))}
      </div>

      {shelter && (
        <div className="grid gap-4 xl:grid-cols-2">
          <Card
            title={`Check-in desk · ${shelter.name}`}
            actions={
              <div className="flex rounded-lg bg-slate-100 p-0.5 text-xs">
                {(
                  [
                    ['FACE', ScanFace, 'Face'],
                    ['QR', QrCode, 'QR'],
                    ['MANUAL', UserSearch, 'Manual'],
                    ['ENROL', UserCheck, 'Enrol face'],
                  ] as const
                ).map(([m, Icon, label]) => (
                  <button
                    key={m}
                    onClick={() => {
                      setMode(m)
                      setDeskError(null)
                      setCandidates(null)
                    }}
                    className={cx('flex items-center gap-1 rounded-md px-2.5 py-1', mode === m ? 'bg-white font-medium shadow' : 'text-slate-600')}
                  >
                    <Icon className="size-3.5" /> {label}
                  </button>
                ))}
              </div>
            }
          >
            {!canManage ? (
              <Empty>You can only check people in at your own shelter.</Empty>
            ) : (
              <div className="space-y-3">
                {(mode === 'FACE' || mode === 'QR' || mode === 'ENROL') && <Camera ref={cam} onQr={mode === 'QR' ? onQr : undefined} />}

                {mode === 'FACE' && (
                  <>
                    <Button onClick={() => void identify()} loading={busy}>
                      <ScanFace className="size-4" /> Identify
                    </Button>
                    <p className="text-xs text-slate-500">
                      The face embedding is computed on this laptop; only 128 numbers are sent. Matches below the threshold are suggestions: confirm identity before check-in.
                    </p>
                    {candidates && candidates.length === 0 && <Empty>No enrolled faces yet. Use Manual or QR, then enrol.</Empty>}
                    {candidates && candidates.length > 0 && (
                      <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                        {candidates.map((c) => (
                          <li key={c.personId} className={cx('flex items-center gap-3 px-3 py-2 text-sm', c.isMatch && 'bg-emerald-50')}>
                            <div className="min-w-0 flex-1">
                              <div className="font-medium">
                                {c.fullName}
                                {c.age != null && <span className="font-normal text-slate-500">, {c.age}</span>}
                              </div>
                              <div className="text-xs text-slate-500">
                                {c.householdCode} · distance {c.distance.toFixed(3)} {c.isMatch ? '· likely match' : '· weak'}
                              </div>
                            </div>
                            <StateBadge state={c.state} />
                            <Button size="sm" variant={c.isMatch ? 'success' : 'secondary'} onClick={() => void checkIn(c.personId, 'FACE', c.distance)}>
                              Confirm & check in
                            </Button>
                          </li>
                        ))}
                      </ul>
                    )}
                    {lastDistance != null && candidates && !candidates.some((c) => c.isMatch) && (
                      <p className="text-xs text-amber-700">No confident match. Accuracy drops for children, injured or muddy faces: use QR or manual ID.</p>
                    )}
                  </>
                )}

                {mode === 'QR' && (
                  <>
                    <p className="text-xs text-slate-500">Scan the QR on the citizen’s app profile (abhedya:person:…), or upload a screenshot.</p>
                    {qrPerson && (
                      <div className="flex items-center gap-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm">
                        <div className="min-w-0 flex-1">
                          <div className="font-medium">{qrPerson.fullName}</div>
                          <div className="text-xs text-slate-600">{qrPerson.householdCode}</div>
                        </div>
                        <StateBadge state={qrPerson.state} />
                        <Button size="sm" variant="success" onClick={() => void checkIn(qrPerson.id, 'QR')}>
                          Confirm & check in
                        </Button>
                      </div>
                    )}
                  </>
                )}

                {mode === 'MANUAL' && <PersonSearch actionLabel="Check in" onPick={(p) => void checkIn(p.id, 'MANUAL')} />}

                {mode === 'ENROL' && (
                  <>
                    {enrolPerson ? (
                      <div className="flex items-center gap-2 rounded-lg bg-slate-50 p-2 text-sm">
                        <span className="flex-1">
                          Enrolling <b>{enrolPerson.fullName}</b> ({enrolPerson.householdCode})
                        </span>
                        <Button size="sm" variant="ghost" onClick={() => setEnrolPerson(null)}>
                          Change
                        </Button>
                      </div>
                    ) : (
                      <PersonSearch actionLabel="Enrol" onPick={setEnrolPerson} />
                    )}
                    <label className="flex items-start gap-2 text-sm">
                      <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-1" />
                      <span>
                        The person agreed to store a face embedding (no photo) for shelter attendance and family matching. It is deleted automatically after the retention period.
                      </span>
                    </label>
                    <Button onClick={() => void enrol()} loading={busy} disabled={!enrolPerson || !consent}>
                      Capture & enrol
                    </Button>
                  </>
                )}
                <ErrorNote error={deskError} />
              </div>
            )}
          </Card>

          <Card title={`Checked in (${checkins.data?.checkins.length ?? 0})`} padded={false}>
            {checkins.loading && !checkins.data && <Spinner />}
            {checkins.data?.checkins.length === 0 && (
              <div className="p-4">
                <Empty>Nobody checked in yet.</Empty>
              </div>
            )}
            <ul className="max-h-[36rem] divide-y divide-slate-100 overflow-y-auto">
              {checkins.data?.checkins.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-sm">
                  <div className="min-w-0 flex-1">
                    <div className="font-medium">
                      {c.fullName}
                      {c.age != null && <span className="font-normal text-slate-500">, {c.age}</span>}
                    </div>
                    <div className="flex flex-wrap items-center gap-1 text-xs text-slate-500">
                      {c.householdCode} · {c.method}
                      {c.matchDistance != null && ` (${c.matchDistance.toFixed(2)})`} · {clock(c.checkedInAt)} · by {c.confirmedBy}
                      {c.vulnerabilities.map((v) => (
                        <Badge key={v} className="bg-rose-50 text-rose-700 ring-rose-200">
                          {VULN_LABEL[v] ?? v}
                        </Badge>
                      ))}
                    </div>
                  </div>
                  <StateBadge state={c.state} />
                  {canManage && c.state !== 'CONFIRMED_SAFE' && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={async () => {
                        try {
                          await api(`/api/persons/${c.personId}/confirm-safe`, { body: {} })
                          t.toast(`${c.fullName} confirmed safe`)
                        } catch (err) {
                          t.error(err)
                        }
                      }}
                    >
                      Confirm safe
                    </Button>
                  )}
                  {canManage && (
                    <ConfirmButton
                      size="sm"
                      variant="ghost"
                      confirmLabel="Check out"
                      onConfirm={async () => {
                        try {
                          await api(`/api/shelters/${selectedId}/checkout`, { body: { personId: c.personId } })
                          t.toast(`${c.fullName} checked out (confirmed safe)`)
                        } catch (err) {
                          t.error(err)
                        }
                      }}
                    >
                      Check out
                    </ConfirmButton>
                  )}
                </li>
              ))}
            </ul>
          </Card>
        </div>
      )}
      {t.node}
    </div>
  )
}
