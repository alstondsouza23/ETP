import { Pause, Play, RotateCcw, ShieldAlert, Smartphone, StepForward, Wifi, WifiOff } from 'lucide-react'
import { type MouseEvent, useCallback, useEffect, useRef, useState } from 'react'

import { Badge, Button, Card, Empty, ErrorNote, Field, Input, Select } from '../components/ui'
import { useIncident } from '../context/IncidentContext'
import { api } from '../lib/api'
import { cx, NEED_LABEL } from '../lib/format'
import { generateKeys, type MeshMessage, payloadBytes, PRIORITY, signMessage } from '../lib/mesh'
import type { UnaccountedPerson } from '../lib/types'

const W = 100
const H = 62
const RANGE = 20
const PER_CONTACT = 3 // messages per contact per tick: shows SOS-first prioritisation

interface Device {
  id: string
  label: string
  personId: string | null
  personName: string
  x: number
  y: number
  vx: number
  vy: number
  online: boolean
  uploading: boolean
  queue: MeshMessage[]
  seen: Set<string>
  handled: Set<string> // delivered (acked) or rejected: safe to drop
  keys: CryptoKeyPair
}

interface LogLine {
  id: number
  text: string
  tone: 'info' | 'good' | 'bad' | 'hop'
}

const shortId = (u: string) => u.slice(0, 4)

export default function MeshPage() {
  const { incident } = useIncident()
  const devices = useRef<Device[]>([])
  const [, setVersion] = useState(0)
  const rerender = () => setVersion((v) => v + 1)
  const [links, setLinks] = useState<Array<[number, number, number, number]>>([])
  const [running, setRunning] = useState(false)
  const [moving, setMoving] = useState(true)
  const [selected, setSelected] = useState<string | null>(null)
  const [log, setLog] = useState<LogLine[]>([])
  const [stats, setStats] = useState({ created: 0, accepted: 0, duplicate: 0, rejected: 0, hops: 0 })
  const [setupBusy, setSetupBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [compose, setCompose] = useState({ need: 'TRAPPED', urgency: 4, message: 'Water at chest level, baby with us', family: true, gps: false })
  const logId = useRef(0)
  const svgRef = useRef<SVGSVGElement>(null)

  const addLog = useCallback((text: string, tone: LogLine['tone'] = 'info') => {
    setLog((l) => [{ id: ++logId.current, text, tone }, ...l].slice(0, 120))
  }, [])

  const setup = async (count = 6) => {
    setSetupBusy(true)
    setError(null)
    try {
      let people: Array<{ id: string; fullName: string }> = []
      if (incident) {
        const r = await api<{ people: UnaccountedPerson[] }>(`/api/incidents/${incident.id}/unaccounted`)
        people = r.people.filter((p) => ['AT_RISK', 'UNKNOWN'].includes(p.state)).map((p) => ({ id: p.id, fullName: p.fullName }))
      }
      const run = Math.random().toString(36).slice(2, 6)
      const out: Device[] = []
      for (let i = 0; i < count; i++) {
        const { keys, publicJwk } = await generateKeys()
        const person = people[i] ?? null
        const id = `sim-${run}-${i + 1}`
        await api('/api/mesh/devices', { body: { deviceId: id, publicKey: publicJwk, personId: person?.id } })
        out.push({
          id,
          label: `Phone ${i + 1}`,
          personId: person?.id ?? null,
          personName: person?.fullName ?? 'Unlinked phone',
          // A loose chain: neighbours start just inside radio range, so a
          // message has to hop phone-to-phone to cross the field.
          x: 10 + i * ((W - 20) / Math.max(1, count - 1)),
          y: 26 + (i % 2) * 8 + Math.random() * 3,
          vx: (Math.random() - 0.5) * 0.4,
          vy: (Math.random() - 0.5) * 0.4,
          online: false,
          uploading: false,
          queue: [],
          seen: new Set(),
          handled: new Set(),
          keys,
        })
      }
      devices.current = out
      setSelected(out[0]!.id)
      setStats({ created: 0, accepted: 0, duplicate: 0, rejected: 0, hops: 0 })
      setLog([])
      addLog(`${count} phones registered their public keys with the server while still online.${people.length ? '' : ' (No at-risk people found, phones are unlinked.)'}`)
      addLog('Network is now down. Phones can only talk to each other within radio range.')
      rerender()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSetupBusy(false)
    }
  }

  const upload = useCallback(
    async (d: Device) => {
      const pending = d.queue.filter((m) => !d.handled.has(m.u))
      if (!pending.length || d.uploading) return
      d.uploading = true
      addLog(`${d.label} has internet: uploading ${pending.length} message(s) as a gateway…`)
      try {
        const r = await api<{ acks: Array<{ u: string; status: string; reason?: string; sosId?: string }> }>('/api/mesh/upload', {
          body: { gatewayDeviceId: d.id, messages: pending },
        })
        for (const a of r.acks) {
          d.handled.add(a.u)
          if (a.status === 'accepted') {
            setStats((s) => ({ ...s, accepted: s.accepted + 1 }))
            addLog(`Server accepted ${shortId(a.u)}${a.sosId ? `: SOS ${a.sosId.slice(0, 8)} is on the coordinator map` : ''}. ACK will spread back.`, 'good')
          } else if (a.status === 'duplicate') {
            setStats((s) => ({ ...s, duplicate: s.duplicate + 1 }))
            addLog(`Server already had ${shortId(a.u)} (arrived by another path): duplicate ignored.`, 'info')
          } else {
            setStats((s) => ({ ...s, rejected: s.rejected + 1 }))
            addLog(`Server REJECTED ${shortId(a.u)}: ${a.reason}`, 'bad')
          }
        }
      } catch (err) {
        addLog(`Upload failed: ${(err as Error).message}`, 'bad')
      } finally {
        d.uploading = false
        rerender()
      }
    },
    [addLog],
  )

  const tick = useCallback(() => {
    const ds = devices.current
    if (!ds.length) return
    if (moving) {
      for (const d of ds) {
        d.vx += (Math.random() - 0.5) * 0.12
        d.vy += (Math.random() - 0.5) * 0.12
        d.vx = Math.max(-0.5, Math.min(0.5, d.vx))
        d.vy = Math.max(-0.5, Math.min(0.5, d.vy))
        d.x += d.vx
        d.y += d.vy
        if (d.x < 3 || d.x > W - 3) d.vx *= -1
        if (d.y < 3 || d.y > H - 3) d.vy *= -1
        d.x = Math.max(3, Math.min(W - 3, d.x))
        d.y = Math.max(3, Math.min(H - 3, d.y))
      }
    }
    const newLinks: Array<[number, number, number, number]> = []
    let hops = 0
    const exchange = (from: Device, to: Device) => {
      const send = from.queue
        .filter((m) => !to.seen.has(m.u) && m.ttl > 0 && !to.handled.has(m.u))
        .sort((a, b) => PRIORITY[a.t] - PRIORITY[b.t])
        .slice(0, PER_CONTACT)
      for (const m of send) {
        to.seen.add(m.u)
        to.queue.push({ ...m, ttl: m.ttl - 1, h: m.h + 1 })
        hops += 1
        addLog(`${from.label} → ${to.label}: ${m.t} ${shortId(m.u)} (hop ${m.h + 1}, ttl ${m.ttl - 1})`, 'hop')
      }
    }
    for (let i = 0; i < ds.length; i++) {
      for (let j = i + 1; j < ds.length; j++) {
        const a = ds[i]!
        const b = ds[j]!
        if (Math.hypot(a.x - b.x, a.y - b.y) > RANGE) continue
        newLinks.push([a.x, a.y, b.x, b.y])
        exchange(a, b)
        exchange(b, a)
        // Delivery acknowledgements spread epidemically too.
        for (const u of a.handled) b.handled.add(u)
        for (const u of b.handled) a.handled.add(u)
      }
    }
    for (const d of ds) {
      const before = d.queue.length
      d.queue = d.queue.filter((m) => !d.handled.has(m.u))
      if (d.queue.length < before) addLog(`${d.label} dropped ${before - d.queue.length} delivered message(s) after receiving the ACK.`, 'info')
    }
    if (hops) setStats((s) => ({ ...s, hops: s.hops + hops }))
    setLinks(newLinks)
    for (const d of ds) if (d.online) void upload(d)
    rerender()
  }, [moving, upload, addLog])

  useEffect(() => {
    if (!running) return
    const t = window.setInterval(tick, 800)
    return () => window.clearInterval(t)
  }, [running, tick])

  const sel = devices.current.find((d) => d.id === selected) ?? null

  const send = async (type: 'SOS' | 'STATUS') => {
    if (!sel) return
    const p: Record<string, unknown> =
      type === 'SOS'
        ? {
            n: compose.need,
            u: compose.urgency,
            ...(compose.message ? { m: compose.message.slice(0, 80) } : {}),
            ...(compose.family ? { f: 1 } : {}),
            ...(compose.gps ? { la: Number((12.935 + Math.random() * 0.005).toFixed(5)), lo: Number((77.62 + Math.random() * 0.005).toFixed(5)) } : {}),
          }
        : { s: 'SAFE' }
    const m = await signMessage(sel.keys.privateKey, sel.id, type, p)
    sel.queue.push(m)
    sel.seen.add(m.u)
    setStats((s) => ({ ...s, created: s.created + 1 }))
    addLog(`${sel.label} (${sel.personName}) created signed ${type} ${shortId(m.u)}: ${payloadBytes(p)} bytes${type === 'SOS' && !compose.gps ? ', no GPS' : ''}.`)
    rerender()
  }

  const spoof = async () => {
    if (!sel) return
    // An attacker signs with their own key but claims to be this phone.
    const { keys } = await generateKeys()
    const m = await signMessage(keys.privateKey, sel.id, 'SOS', { n: 'MEDICAL', u: 5, m: 'fake emergency' })
    sel.queue.push(m)
    sel.seen.add(m.u)
    addLog(`Spoofed SOS ${shortId(m.u)} injected, claiming to come from ${sel.label} but signed with an attacker's key.`, 'bad')
    rerender()
  }

  const onFieldClick = (e: MouseEvent<SVGSVGElement>) => {
    if (!sel || !svgRef.current) return
    const pt = svgRef.current.createSVGPoint()
    pt.x = e.clientX
    pt.y = e.clientY
    const ctm = svgRef.current.getScreenCTM()
    if (!ctm) return
    const p = pt.matrixTransform(ctm.inverse())
    sel.x = Math.max(3, Math.min(W - 3, p.x))
    sel.y = Math.max(3, Math.min(H - 3, p.y))
    rerender()
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold">Offline mesh simulator</h1>
        <p className="text-sm text-slate-500">
          A browser app cannot do phone-to-phone radio, so the mesh runs here. Each message has a UUID, type, compact payload, TTL, hop count and an ECDSA signature. Phones exchange messages the other has not seen (SOS first). Any phone that regains internet becomes a gateway: it uploads to the server, which deduplicates by UUID, and the acknowledgement spreads back so phones drop delivered messages.
        </p>
      </div>
      <ErrorNote error={error} />

      {devices.current.length === 0 ? (
        <Card>
          <Empty>
            <div className="space-y-3">
              <p>Create virtual phones linked to at-risk people in the selected incident{incident ? ` (${incident.name})` : ''}.</p>
              <Button loading={setupBusy} onClick={() => void setup(6)}>
                <Smartphone className="size-4" /> Set up 6 phones
              </Button>
            </div>
          </Empty>
        </Card>
      ) : (
        <div className="grid gap-4 xl:grid-cols-3">
          <div className="space-y-3 xl:col-span-2">
            <div className="flex flex-wrap items-center gap-2">
              <Button onClick={() => setRunning(!running)}>
                {running ? <Pause className="size-4" /> : <Play className="size-4" />} {running ? 'Pause' : 'Run'}
              </Button>
              <Button variant="secondary" onClick={tick} disabled={running}>
                <StepForward className="size-4" /> Step
              </Button>
              <label className="flex items-center gap-1.5 text-sm">
                <input type="checkbox" checked={moving} onChange={(e) => setMoving(e.target.checked)} /> Phones move
              </label>
              <Button variant="ghost" onClick={() => void setup(devices.current.length)} loading={setupBusy}>
                <RotateCcw className="size-4" /> Reset
              </Button>
              <div className="ml-auto flex flex-wrap gap-1.5 text-xs">
                <Badge>Created {stats.created}</Badge>
                <Badge>Hops {stats.hops}</Badge>
                <Badge className="bg-emerald-50 text-emerald-700 ring-emerald-200">Delivered {stats.accepted}</Badge>
                <Badge>Duplicates {stats.duplicate}</Badge>
                <Badge className="bg-red-50 text-red-700 ring-red-200">Rejected {stats.rejected}</Badge>
              </div>
            </div>
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-900">
              <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} className="block w-full cursor-crosshair" onClick={onFieldClick}>
                <defs>
                  <pattern id="grid" width="10" height="10" patternUnits="userSpaceOnUse">
                    <path d="M 10 0 L 0 0 0 10" fill="none" stroke="#1e293b" strokeWidth="0.2" />
                  </pattern>
                </defs>
                <rect width={W} height={H} fill="url(#grid)" />
                {devices.current.map((d) => (
                  <circle key={`r-${d.id}`} cx={d.x} cy={d.y} r={RANGE} fill={d.id === selected ? '#38bdf8' : '#94a3b8'} opacity={d.id === selected ? 0.08 : 0.04} />
                ))}
                {links.map(([x1, y1, x2, y2], i) => (
                  <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} stroke="#facc15" strokeWidth="0.35" strokeDasharray="1 0.8" opacity="0.9" />
                ))}
                {devices.current.map((d) => {
                  const sos = d.queue.some((m) => m.t === 'SOS')
                  return (
                    <g
                      key={d.id}
                      onClick={(e) => {
                        e.stopPropagation()
                        setSelected(d.id)
                      }}
                      className="cursor-pointer"
                    >
                      <circle cx={d.x} cy={d.y} r={2.6} fill={d.online ? '#22c55e' : sos ? '#ef4444' : '#e2e8f0'} stroke={d.id === selected ? '#38bdf8' : '#0f172a'} strokeWidth={d.id === selected ? 0.7 : 0.4} />
                      <text x={d.x} y={d.y + 0.9} textAnchor="middle" fontSize="2.4" fontWeight="700" fill="#0f172a">
                        {d.label.replace('Phone ', '')}
                      </text>
                      {d.queue.length > 0 && (
                        <g>
                          <circle cx={d.x + 2.6} cy={d.y - 2.4} r={1.5} fill="#f59e0b" />
                          <text x={d.x + 2.6} y={d.y - 1.85} textAnchor="middle" fontSize="1.7" fontWeight="700" fill="#0f172a">
                            {d.queue.length}
                          </text>
                        </g>
                      )}
                      <text x={d.x} y={d.y + 5.2} textAnchor="middle" fontSize="1.8" fill="#cbd5e1">
                        {d.personName.split(' ')[0]}
                        {d.online ? ' · online' : ''}
                      </text>
                    </g>
                  )
                })}
              </svg>
            </div>
            <p className="text-xs text-slate-500">
              Click a phone to select it, click the field to move it. Red = carrying an SOS, green = has internet (gateway), amber bubble = messages carried. Yellow lines are radio contacts this tick.
            </p>
          </div>

          <div className="space-y-4">
            {sel && (
              <Card
                title={
                  <span className="flex items-center gap-2">
                    {sel.label} <span className="font-normal text-slate-500">{sel.personName}</span>
                  </span>
                }
                actions={
                  <Button
                    size="sm"
                    variant={sel.online ? 'success' : 'secondary'}
                    onClick={() => {
                      sel.online = !sel.online
                      addLog(`${sel.label} ${sel.online ? 'regained internet (gateway)' : 'lost internet'}.`, sel.online ? 'good' : 'info')
                      if (sel.online) void upload(sel)
                      rerender()
                    }}
                  >
                    {sel.online ? <Wifi className="size-3.5" /> : <WifiOff className="size-3.5" />}
                    {sel.online ? 'Online' : 'Offline'}
                  </Button>
                }
              >
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-2">
                    <Field label="Need">
                      <Select value={compose.need} onChange={(e) => setCompose({ ...compose, need: e.target.value })}>
                        {Object.keys(NEED_LABEL).map((n) => (
                          <option key={n} value={n}>
                            {NEED_LABEL[n]}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field label="Urgency">
                      <Select value={compose.urgency} onChange={(e) => setCompose({ ...compose, urgency: Number(e.target.value) })}>
                        {[1, 2, 3, 4, 5].map((u) => (
                          <option key={u}>{u}</option>
                        ))}
                      </Select>
                    </Field>
                  </div>
                  <Field label="Message (kept short: < 200 bytes total)">
                    <Input value={compose.message} maxLength={80} onChange={(e) => setCompose({ ...compose, message: e.target.value })} />
                  </Field>
                  <div className="flex flex-wrap gap-3 text-sm">
                    <label className="flex items-center gap-1.5">
                      <input type="checkbox" checked={compose.family} onChange={(e) => setCompose({ ...compose, family: e.target.checked })} /> Whole household
                    </label>
                    <label className="flex items-center gap-1.5">
                      <input type="checkbox" checked={compose.gps} onChange={(e) => setCompose({ ...compose, gps: e.target.checked })} /> Attach GPS
                    </label>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button variant="danger" onClick={() => void send('SOS')}>
                      Send SOS
                    </Button>
                    <Button variant="secondary" onClick={() => void send('STATUS')}>
                      Send “I’m safe”
                    </Button>
                    <Button variant="ghost" onClick={() => void spoof()}>
                      <ShieldAlert className="size-4" /> Inject spoof
                    </Button>
                  </div>
                  <div>
                    <div className="mb-1 text-xs font-medium text-slate-600">Carrying ({sel.queue.length})</div>
                    {sel.queue.length === 0 ? (
                      <div className="text-xs text-slate-400">Nothing queued.</div>
                    ) : (
                      <ul className="space-y-1 text-xs">
                        {[...sel.queue]
                          .sort((a, b) => PRIORITY[a.t] - PRIORITY[b.t])
                          .map((m) => (
                            <li key={m.u} className="flex items-center gap-1.5 font-mono">
                              <Badge className={m.t === 'SOS' ? 'bg-red-50 text-red-700 ring-red-200' : undefined}>{m.t}</Badge>
                              {shortId(m.u)} · from {m.o.split('-').pop()} · hop {m.h} · ttl {m.ttl}
                            </li>
                          ))}
                      </ul>
                    )}
                  </div>
                </div>
              </Card>
            )}
            <Card title="Event log" padded={false}>
              <ul className="max-h-80 space-y-0.5 overflow-y-auto p-3 font-mono text-[11px]">
                {log.map((l) => (
                  <li
                    key={l.id}
                    className={cx(l.tone === 'good' && 'text-emerald-700', l.tone === 'bad' && 'text-red-600', l.tone === 'hop' && 'text-slate-500', l.tone === 'info' && 'text-slate-800')}
                  >
                    {l.text}
                  </li>
                ))}
              </ul>
            </Card>
          </div>
        </div>
      )}
    </div>
  )
}
