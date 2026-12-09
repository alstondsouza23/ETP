import { CloudRain, Pencil, Play, Trash2, Undo2 } from 'lucide-react'
import { useState } from 'react'
import { CircleMarker, Polygon, Polyline, useMapEvents } from 'react-leaflet'

import { LiveMap } from '../components/LiveMap'
import { Badge, Button, Card, ConfirmButton, ErrorNote, Field, Input, Select, Spinner, TierBadge, useToast } from '../components/ui'
import { useApi } from '../hooks/useApi'
import { api } from '../lib/api'
import { dateTime, TIER_META } from '../lib/format'
import type { FeatureCollection, Hazard, Tier, ZoneProps } from '../lib/types'

interface RunResult {
  engine: 'python' | 'fallback'
  modelVersion: string
  results: Array<{
    zoneName: string
    hazard_type: Hazard
    score: number
    tier: Tier
    previousTier: Tier | null
    reason: string
    data_source: string
    drivers?: Array<{ feature: string; contribution: number }>
    features: Record<string, number | string | null>
  }>
  alerts: Array<{ id: string; kind: string; status: string; title: string }>
}

const SLIDERS = [
  { key: 'rain_72h_mm', label: '72h rainfall', unit: 'mm', min: 0, max: 400, step: 5 },
  { key: 'rain_24h_mm', label: '24h rainfall', unit: 'mm', min: 0, max: 260, step: 5 },
  { key: 'rain_forecast_24h_mm', label: 'Forecast next 24h', unit: 'mm', min: 0, max: 200, step: 5 },
  { key: 'river_level_m', label: 'River level', unit: 'm', min: 0, max: 6, step: 0.1 },
  { key: 'river_trend_m_per_hr', label: 'River trend', unit: 'm/h', min: -0.2, max: 0.5, step: 0.01 },
  { key: 'soil_moisture', label: 'Soil moisture', unit: 'm³/m³', min: 0, max: 0.6, step: 0.01 },
  { key: 'wind_kmh', label: 'Wind', unit: 'km/h', min: 0, max: 200, step: 5 },
] as const

const PRESETS: Record<string, Record<string, number>> = {
  Calm: { rain_72h_mm: 10, rain_24h_mm: 4, rain_forecast_24h_mm: 5, river_level_m: 1.0, river_trend_m_per_hr: 0, soil_moisture: 0.18, wind_kmh: 12 },
  Orange: { rain_72h_mm: 150, rain_24h_mm: 60, rain_forecast_24h_mm: 40, river_level_m: 2.2, river_trend_m_per_hr: 0.05, soil_moisture: 0.33, wind_kmh: 25 },
  Red: { rain_72h_mm: 210, rain_24h_mm: 95, rain_forecast_24h_mm: 80, river_level_m: 2.6, river_trend_m_per_hr: 0.12, soil_moisture: 0.42, wind_kmh: 35 },
}

function DrawLayer({ points, setPoints }: { points: Array<[number, number]>; setPoints: (p: Array<[number, number]>) => void }) {
  useMapEvents({ click: (e) => setPoints([...points, [e.latlng.lat, e.latlng.lng]]) })
  return (
    <>
      {points.length >= 3 ? <Polygon positions={points} pathOptions={{ color: '#7c3aed', dashArray: '4 4' }} /> : <Polyline positions={points} pathOptions={{ color: '#7c3aed' }} />}
      {points.map((p, i) => (
        <CircleMarker key={i} center={p} radius={4} pathOptions={{ color: '#7c3aed', fillOpacity: 1 }} />
      ))}
    </>
  )
}

export default function RiskPage() {
  const t = useToast()
  const zones = useApi<FeatureCollection<ZoneProps>>('/api/zones', ['zones', 'risk_scores'])
  const [zoneId, setZoneId] = useState('')
  const [values, setValues] = useState<Record<string, number>>(PRESETS.Orange!)
  const [result, setResult] = useState<RunResult | null>(null)
  const [busy, setBusy] = useState<'live' | 'sim' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [drawing, setDrawing] = useState(false)
  const [points, setPoints] = useState<Array<[number, number]>>([])
  const [zoneForm, setZoneForm] = useState({ name: '', hazardType: 'FLOOD' as Hazard, riverDangerLevelM: '', slopeDeg: '' })
  const selectedZone = zones.data?.features.find((z) => z.id === zoneId) ?? zones.data?.features[0]

  const run = async (mode: 'live' | 'sim') => {
    setBusy(mode)
    setError(null)
    try {
      const body =
        mode === 'live'
          ? { useLiveWeather: true }
          : { zoneIds: [selectedZone!.id], overrides: { [selectedZone!.id]: values } }
      const r = await api<RunResult>('/api/risk/run', { body })
      setResult(r)
      if (r.alerts.length) t.toast(`${r.alerts.length} alert(s): ${r.alerts.map((a) => `${a.kind} ${a.status.toLowerCase().replace('_', ' ')}`).join(', ')}`)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const saveZone = async () => {
    try {
      const ring = [...points.map(([lat, lng]) => [lng, lat]), [points[0]![1], points[0]![0]]]
      const r = await api<{ householdsInZone: number }>('/api/zones', {
        body: {
          name: zoneForm.name,
          hazardType: zoneForm.hazardType,
          geometry: { type: 'Polygon', coordinates: [ring] },
          riverDangerLevelM: zoneForm.riverDangerLevelM ? Number(zoneForm.riverDangerLevelM) : undefined,
          slopeDeg: zoneForm.slopeDeg ? Number(zoneForm.slopeDeg) : undefined,
        },
      })
      t.toast(`Zone saved; ${r.householdsInZone} households matched by point-in-polygon`)
      setPoints([])
      setDrawing(false)
      setZoneForm({ name: '', hazardType: 'FLOOD', riverDangerLevelM: '', slopeDeg: '' })
    } catch (err) {
      t.error(err)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">Zones & risk</h1>
          <p className="text-sm text-slate-500">
            Hybrid model per zone and hazard: XGBoost on rainfall, river level, soil moisture and slope, with hard thresholds as a safety net. Live inputs from Open-Meteo every 15 minutes.
          </p>
        </div>
        <Button variant="secondary" onClick={() => void run('live')} loading={busy === 'live'}>
          <CloudRain className="size-4" /> Run live assessment now
        </Button>
      </div>

      <div className="grid gap-4 xl:grid-cols-5">
        <div className="space-y-4 xl:col-span-3">
          <LiveMap layers={['zones', 'shelters']} height={420} showLegend={false}>
            {drawing && <DrawLayer points={points} setPoints={setPoints} />}
          </LiveMap>
          <Card
            title="Hazard zones"
            actions={
              drawing ? (
                <>
                  <Button size="sm" variant="ghost" onClick={() => setPoints(points.slice(0, -1))} disabled={!points.length}>
                    <Undo2 className="size-3.5" /> Undo
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => { setDrawing(false); setPoints([]) }}>
                    Cancel
                  </Button>
                </>
              ) : (
                <Button size="sm" variant="secondary" onClick={() => setDrawing(true)}>
                  <Pencil className="size-3.5" /> Draw new zone
                </Button>
              )
            }
            padded={false}
          >
            {drawing && (
              <div className="space-y-2 border-b border-slate-100 bg-violet-50 p-4">
                <p className="text-sm text-violet-800">Click on the map to add corners ({points.length} so far, at least 3).</p>
                <div className="grid gap-2 sm:grid-cols-4">
                  <Input placeholder="Zone name" value={zoneForm.name} onChange={(e) => setZoneForm({ ...zoneForm, name: e.target.value })} />
                  <Select value={zoneForm.hazardType} onChange={(e) => setZoneForm({ ...zoneForm, hazardType: e.target.value as Hazard })}>
                    <option>FLOOD</option>
                    <option>LANDSLIDE</option>
                    <option>CYCLONE</option>
                  </Select>
                  <Input placeholder="River danger level (m)" value={zoneForm.riverDangerLevelM} onChange={(e) => setZoneForm({ ...zoneForm, riverDangerLevelM: e.target.value })} />
                  <Input placeholder="Slope (deg)" value={zoneForm.slopeDeg} onChange={(e) => setZoneForm({ ...zoneForm, slopeDeg: e.target.value })} />
                </div>
                <Button size="sm" onClick={() => void saveZone()} disabled={points.length < 3 || !zoneForm.name}>
                  Save zone
                </Button>
              </div>
            )}
            {zones.loading && !zones.data && <Spinner />}
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs text-slate-500 uppercase">
                <tr>
                  <th className="px-4 py-2">Zone</th>
                  <th className="px-4 py-2">People</th>
                  <th className="px-4 py-2">Risk</th>
                  <th className="px-4 py-2">Reason</th>
                  <th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {zones.data?.features.map((z) => (
                  <tr key={z.id}>
                    <td className="px-4 py-2">
                      <div className="font-medium">{z.properties.name}</div>
                      <div className="text-xs text-slate-500">
                        {z.properties.hazardType}
                        {z.properties.riverDangerLevelM != null && ` · danger mark ${z.properties.riverDangerLevelM} m`}
                        {z.properties.slopeDeg != null && ` · slope ${z.properties.slopeDeg}°`}
                      </div>
                    </td>
                    <td className="px-4 py-2 tabular-nums">
                      {z.properties.persons} <span className="text-xs text-slate-400">({z.properties.households} hh)</span>
                    </td>
                    <td className="px-4 py-2">
                      <TierBadge tier={z.properties.riskTier} />
                      {z.properties.riskScore != null && <div className="text-xs text-slate-500">{(z.properties.riskScore * 100).toFixed(0)}% · {dateTime(z.properties.riskComputedAt)}</div>}
                    </td>
                    <td className="max-w-72 px-4 py-2 text-xs text-slate-600">{z.properties.riskReason ?? '—'}</td>
                    <td className="px-4 py-2">
                      <ConfirmButton
                        size="sm"
                        variant="ghost"
                        confirmLabel="Delete"
                        onConfirm={async () => {
                          try {
                            await api(`/api/zones/${z.id}`, { method: 'DELETE' })
                            t.toast('Zone deleted')
                          } catch (err) {
                            t.error(err)
                          }
                        }}
                      >
                        <Trash2 className="size-3.5" />
                      </ConfirmButton>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>

        <div className="space-y-4 xl:col-span-2">
          <Card title="Scenario simulator">
            <div className="space-y-3">
              <Field label="Zone">
                <Select value={selectedZone?.id ?? ''} onChange={(e) => setZoneId(e.target.value)}>
                  {zones.data?.features.map((z) => (
                    <option key={z.id} value={z.id}>
                      {z.properties.name} ({z.properties.hazardType})
                    </option>
                  ))}
                </Select>
              </Field>
              <div className="flex gap-2">
                {Object.keys(PRESETS).map((p) => (
                  <Button key={p} size="sm" variant="secondary" onClick={() => setValues(PRESETS[p]!)}>
                    {p}
                  </Button>
                ))}
              </div>
              {SLIDERS.map((s) => (
                <div key={s.key}>
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-600">{s.label}</span>
                    <span className="font-medium tabular-nums">
                      {values[s.key] ?? 0} {s.unit}
                    </span>
                  </div>
                  <input
                    type="range"
                    className="w-full accent-slate-900"
                    min={s.min}
                    max={s.max}
                    step={s.step}
                    value={values[s.key] ?? 0}
                    onChange={(e) => setValues({ ...values, [s.key]: Number(e.target.value) })}
                  />
                </div>
              ))}
              <Button className="w-full" onClick={() => void run('sim')} loading={busy === 'sim'} disabled={!selectedZone}>
                <Play className="size-4" /> Score this scenario
              </Button>
              <p className="text-xs text-slate-500">Scores and alerts are real: an Orange result sends a citizen advisory, a Red result drafts an evacuation alert for approval.</p>
              <ErrorNote error={error} />
            </div>
          </Card>

          {result && (
            <Card title={`Result · ${result.engine === 'python' ? `model ${result.modelVersion}` : 'threshold fallback (risk service offline)'}`}>
              <div className="space-y-3">
                {result.results.map((r) => (
                  <div key={r.zoneName} className="rounded-lg border p-3" style={{ borderColor: TIER_META[r.tier].color }}>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{r.zoneName}</span>
                      <TierBadge tier={r.tier} />
                      <span className="text-sm tabular-nums">{(r.score * 100).toFixed(0)}%</span>
                      {r.previousTier && r.previousTier !== r.tier && <span className="text-xs text-slate-500">was {r.previousTier}</span>}
                      <Badge>{r.data_source}</Badge>
                    </div>
                    <p className="mt-1 text-sm text-slate-700">{r.reason}</p>
                    {r.drivers && r.drivers.length > 0 && (
                      <div className="mt-2 space-y-1">
                        {r.drivers.map((d) => (
                          <div key={d.feature} className="flex items-center gap-2 text-xs">
                            <span className="w-40 text-slate-600">{d.feature}</span>
                            <div className="h-1.5 flex-1 rounded bg-slate-100">
                              <div className="h-full rounded" style={{ width: `${Math.min(100, Math.abs(d.contribution) * 25)}%`, background: d.contribution > 0 ? '#dc2626' : '#16a34a' }} />
                            </div>
                            <span className="w-10 text-right tabular-nums">{d.contribution > 0 ? '+' : ''}{d.contribution.toFixed(2)}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
                {result.alerts.map((a) => (
                  <div key={a.id} className="rounded bg-slate-50 px-3 py-2 text-sm">
                    Alert: <b>{a.title}</b> ({a.status.replace('_', ' ').toLowerCase()})
                  </div>
                ))}
              </div>
            </Card>
          )}
        </div>
      </div>
      {t.node}
    </div>
  )
}
