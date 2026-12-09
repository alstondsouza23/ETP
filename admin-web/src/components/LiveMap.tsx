import 'leaflet/dist/leaflet.css'

import L from 'leaflet'
import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { CircleMarker, GeoJSON, MapContainer, Marker, Polyline, Popup, TileLayer, Tooltip, useMap } from 'react-leaflet'

import { useApi } from '../hooks/useApi'
import { CONFIDENCE_META, NEED_LABEL, STATE_META, TIER_META, timeAgo, VULN_LABEL } from '../lib/format'
import type { Assignment, FeatureCollection, MapPerson, QueueItem, Shelter, Team, ZoneProps } from '../lib/types'
import { formatDistance, formatDuration, getShortestPath, type ShortestRoute } from '../utils/shortestPath'

export type Layer = 'people' | 'zones' | 'shelters' | 'teams' | 'sos' | 'routes'

const DEFAULT_CENTER: [number, number] = [12.9395, 77.6265]

function divIcon(html: string, size: [number, number]) {
  return L.divIcon({ html, className: 'abhedya-icon', iconSize: size, iconAnchor: [size[0] / 2, size[1] / 2] })
}

const shelterIcon = (s: Shelter) =>
  divIcon(
    `<div class="map-pin pin-shelter" title="${s.name}"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M3 10.5 12 3l9 7.5V21H3z"/></svg><span>${s.occupancy}/${s.capacity}</span></div>`,
    [64, 26],
  )
const teamIcon = (t: Team) =>
  divIcon(
    `<div class="map-pin pin-team ${t.status === 'BUSY' ? 'busy' : ''}" title="${t.name}"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M3 7h11v9H3zM14 10h4l3 3v3h-7z"/><circle cx="7" cy="17" r="2"/><circle cx="17" cy="17" r="2"/></svg></div>`,
    [26, 26],
  )
const sosIcon = (s: QueueItem) => divIcon(`<div class="map-pin pin-sos"><span>SOS${s.reportCount > 1 ? ` ×${s.reportCount}` : ''}</span></div>`, [52, 24])

/** Spread people who share a household point so each marker stays visible. */
function jitter(features: Array<{ id: string; lat: number; lng: number }>) {
  const groups = new Map<string, number>()
  const out = new Map<string, [number, number]>()
  for (const f of features) {
    const key = `${f.lat.toFixed(5)},${f.lng.toFixed(5)}`
    const n = groups.get(key) ?? 0
    groups.set(key, n + 1)
    if (n === 0) out.set(f.id, [f.lat, f.lng])
    else {
      const angle = n * 2.1
      const r = 0.00009 * Math.ceil(n / 6 + 0.5)
      out.set(f.id, [f.lat + r * Math.sin(angle), f.lng + r * Math.cos(angle)])
    }
  }
  return out
}

function FitBounds({ zones }: { zones: FeatureCollection<ZoneProps> | null }) {
  const map = useMap()
  const [done, setDone] = useState(false)
  useEffect(() => {
    if (done || !zones?.features.length) return
    const layer = L.geoJSON(zones as unknown as GeoJSON.GeoJsonObject)
    // Focus on the populated urban zones rather than every zone.
    const populated = zones.features.filter((f) => f.properties.persons > 0)
    const target = populated.length ? L.geoJSON({ type: 'FeatureCollection', features: populated } as unknown as GeoJSON.GeoJsonObject) : layer
    const b = target.getBounds()
    if (b.isValid()) map.fitBounds(b.pad(0.25))
    setDone(true)
  }, [zones, map, done])
  return null
}

interface ActiveRouteData {
  assignment: Assignment
  route: ShortestRoute
}

function RouteFocusController({ focusedId, routes }: { focusedId?: string | null; routes: ActiveRouteData[] }) {
  const map = useMap()
  useEffect(() => {
    if (!focusedId) return
    const target = routes.find((r) => r.assignment.id === focusedId)
    if (target && target.route.waypoints.length > 0) {
      const bounds = L.latLngBounds(target.route.waypoints)
      map.fitBounds(bounds.pad(0.2), { duration: 1 })
    }
  }, [focusedId, routes, map])
  return null
}

export function LiveMap({
  incidentId,
  layers = ['people', 'zones', 'shelters', 'teams', 'sos', 'routes'],
  height = 520,
  onSelectPerson,
  focusedRouteAssignmentId,
  children,
  showLegend = true,
}: {
  incidentId?: string | null
  layers?: Layer[]
  height?: number | string
  onSelectPerson?: (id: string) => void
  focusedRouteAssignmentId?: string | null
  children?: ReactNode
  showLegend?: boolean
}) {
  const [visible, setVisible] = useState<Set<Layer>>(() => new Set(layers))
  const has = (l: Layer) => layers.includes(l) && visible.has(l)

  const zones = useApi<FeatureCollection<ZoneProps>>(layers.includes('zones') ? '/api/zones' : null, ['zones', 'risk_scores'])
  const people = useApi<FeatureCollection<MapPerson>>(
    layers.includes('people') && incidentId ? `/api/incidents/${incidentId}/map` : null,
    ['persons', 'shelter_checkins'],
  )
  const shelters = useApi<{ shelters: Shelter[] }>(layers.includes('shelters') ? '/api/shelters' : null, ['shelter_checkins', 'shelters'])
  const teams = useApi<{ teams: Team[] }>(layers.includes('teams') ? '/api/rescue/teams' : null, ['rescue_teams', 'assignments'])
  const queue = useApi<{ queue: QueueItem[] }>(layers.includes('sos') ? '/api/rescue/queue' : null, ['sos_reports'])
  const assignments = useApi<{ assignments: Assignment[] }>(
    layers.includes('routes') ? '/api/rescue/assignments' : null,
    ['assignments', 'rescue_teams', 'sos_reports'],
  )

  const [activeRoutes, setActiveRoutes] = useState<ActiveRouteData[]>([])

  useEffect(() => {
    const list = assignments.data?.assignments ?? []
    const active = list.filter(
      (a) =>
        a.teamLat != null &&
        a.teamLng != null &&
        a.lat != null &&
        a.lng != null &&
        ['ASSIGNED', 'EN_ROUTE', 'ON_SITE'].includes(a.status),
    )
    if (active.length === 0) {
      setActiveRoutes([])
      return
    }
    let cancelled = false
    Promise.all(
      active.map(async (a) => {
        const route = await getShortestPath(a.teamLat!, a.teamLng!, a.lat!, a.lng!)
        return { assignment: a, route }
      }),
    ).then((resolved) => {
      if (!cancelled) setActiveRoutes(resolved)
    })
    return () => {
      cancelled = true
    }
  }, [assignments.data])

  const personPositions = useMemo(() => {
    const feats = (people.data?.features ?? []).map((f) => {
      const [lng, lat] = f.geometry.coordinates as [number, number]
      return { id: f.id, lat, lng }
    })
    return jitter(feats)
  }, [people.data])

  const zoneKey = useMemo(
    () => (zones.data?.features ?? []).map((f) => `${f.id}:${f.properties.riskTier}`).join('|'),
    [zones.data],
  )

  return (
    <div className="relative overflow-hidden rounded-xl border border-slate-200" style={{ height }}>
      <MapContainer center={DEFAULT_CENTER} zoom={14} style={{ height: '100%', width: '100%' }} scrollWheelZoom>
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <FitBounds zones={zones.data} />

        {has('zones') && zones.data && (
          <GeoJSON
            key={zoneKey}
            data={zones.data as unknown as GeoJSON.GeoJsonObject}
            style={(f) => {
              const p = (f as unknown as { properties: ZoneProps }).properties
              const color = p.riskTier ? TIER_META[p.riskTier].color : '#64748b'
              return { color, weight: 2, fillColor: color, fillOpacity: 0.12, dashArray: p.hazardType === 'LANDSLIDE' ? '6 4' : undefined }
            }}
            onEachFeature={(f, layer) => {
              const p = (f as unknown as { properties: ZoneProps }).properties
              layer.bindTooltip(
                `<b>${p.name}</b><br/>${p.hazardType} · ${p.persons} people<br/>Risk: ${p.riskTier ?? 'not scored'}${p.riskReason ? `<br/><span style="color:#475569">${p.riskReason}</span>` : ''}`,
                { sticky: true },
              )
            }}
          />
        )}

        {has('shelters') &&
          shelters.data?.shelters.map((s) => (
            <Marker key={s.id} position={[s.location.lat, s.location.lng]} icon={shelterIcon(s)}>
              <Popup>
                <div className="text-sm">
                  <div className="font-semibold">{s.name}</div>
                  <div>
                    Occupancy {s.occupancy}/{s.capacity} · {s.available} free
                  </div>
                  <div className="text-slate-500">
                    {[s.hasMedic && 'Medic', s.hasColdStorage && 'Cold storage', s.roadAccess ? 'Road access' : 'No road access'].filter(Boolean).join(' · ')}
                  </div>
                </div>
              </Popup>
            </Marker>
          ))}

        {has('teams') &&
          teams.data?.teams
            .filter((t) => t.lat != null && t.lng != null)
            .map((t) => (
              <Marker key={t.id} position={[t.lat!, t.lng!]} icon={teamIcon(t)}>
                <Tooltip>
                  {t.name} · {t.status}
                  {t.assignmentStatus ? ` (${t.assignmentStatus})` : ''}
                </Tooltip>
              </Marker>
            ))}

        {has('people') &&
          people.data?.features.map((f) => {
            const p = f.properties
            const pos = personPositions.get(f.id)
            if (!pos) return null
            const color = STATE_META[p.state].color
            const style =
              p.confidence === 'LIVE'
                ? { color: '#ffffff', weight: 2, fillOpacity: 0.95 }
                : p.confidence === 'STALE'
                  ? { color, weight: 2, fillOpacity: 0.5, dashArray: '3 3' }
                  : { color, weight: 2, fillOpacity: 0.15, dashArray: '2 3' }
            return (
              <CircleMarker key={f.id} center={pos} radius={p.unaccounted ? 8 : 6} pathOptions={{ ...style, fillColor: color }}>
                <Popup>
                  <div className="min-w-48 text-sm">
                    <div className="font-semibold">
                      {p.fullName}
                      {p.age != null ? `, ${p.age}` : ''}
                    </div>
                    <div style={{ color }}>{STATE_META[p.state].label}</div>
                    <div className="text-slate-500">
                      {CONFIDENCE_META[p.confidence].label} · contact {timeAgo(p.lastContactAt)}
                    </div>
                    {p.vulnerabilities.length > 0 && <div>{p.vulnerabilities.map((v) => VULN_LABEL[v] ?? v).join(', ')}</div>}
                    {p.shelterName && <div>{p.shelterName}</div>}
                    <div className="text-slate-500">{p.householdCode}</div>
                    {onSelectPerson && (
                      <button className="mt-1 text-blue-600 underline" onClick={() => onSelectPerson(p.id)}>
                        Open timeline
                      </button>
                    )}
                  </div>
                </Popup>
              </CircleMarker>
            )
          })}

        {has('sos') &&
          queue.data?.queue
            .filter((s) => s.lat != null && s.lng != null)
            .map((s) => (
              <Marker key={s.id} position={[s.lat!, s.lng!]} icon={sosIcon(s)} zIndexOffset={1000}>
                <Popup>
                  <div className="text-sm">
                    <div className="font-semibold text-red-700">
                      {NEED_LABEL[s.needCode] ?? s.needCode} · urgency {s.urgency}
                    </div>
                    <div>{s.aiSummary ?? s.message ?? 'No message'}</div>
                    <div className="text-slate-500">
                      {s.people.length} people · {s.locationConfidence ?? 'no location'} · {timeAgo(s.createdAt)}
                    </div>
                  </div>
                </Popup>
              </Marker>
            ))}
        {has('routes') && (
          <>
            <RouteFocusController focusedId={focusedRouteAssignmentId} routes={activeRoutes} />
            {activeRoutes.map(({ assignment: a, route }) => {
              const isFocused = focusedRouteAssignmentId === a.id
              const midPoint = route.waypoints[Math.floor(route.waypoints.length / 2)]!
              const statusColor = a.status === 'ON_SITE' ? '#059669' : a.status === 'EN_ROUTE' ? '#2563eb' : '#7c3aed'

              return (
                <div key={a.id}>
                  {/* Glowing background line for high visibility on any map tile */}
                  <Polyline
                    positions={route.waypoints}
                    pathOptions={{
                      color: isFocused ? '#f59e0b' : statusColor,
                      weight: isFocused ? 8 : 6,
                      opacity: 0.4,
                      lineCap: 'round',
                      lineJoin: 'round',
                    }}
                  />
                  {/* Primary tactical route line */}
                  <Polyline
                    positions={route.waypoints}
                    pathOptions={{
                      color: isFocused ? '#fbbf24' : statusColor,
                      weight: isFocused ? 5 : 3.5,
                      opacity: 0.95,
                      dashArray: '8 6',
                    }}
                  >
                    <Popup>
                      <div className="text-xs space-y-1.5 p-1 min-w-48">
                        <div className="font-bold text-slate-900 flex items-center justify-between border-b border-slate-100 pb-1">
                          <span>⚡ Evacuation Route</span>
                          <span
                            className="rounded px-1.5 py-0.5 text-[10px] font-bold text-white uppercase"
                            style={{ background: statusColor }}
                          >
                            {a.status.replace('_', ' ')}
                          </span>
                        </div>
                        <div className="font-medium text-slate-800">
                          <b>Team:</b> {a.teamName}
                        </div>
                        <div className="text-slate-600">
                          <b>Destination:</b> {NEED_LABEL[a.needCode] ?? a.needCode} (Urgency U{a.urgency})
                        </div>
                        <div className="font-semibold text-emerald-700 bg-emerald-50 rounded p-1.5 border border-emerald-200">
                          Shortest Path: {formatDistance(route.distanceM)} · Est. {formatDuration(route.durationS)}
                        </div>
                        <div className="text-[10px] text-slate-400">
                          Routing: {route.source === 'ROAD_NETWORK' ? 'OpenStreetMap Roads (OSRM)' : 'Direct Shortest Path'}
                        </div>
                      </div>
                    </Popup>
                    <Tooltip sticky>
                      <b>{a.teamName} ➔ SOS ({a.needCode})</b>: {formatDistance(route.distanceM)} ({formatDuration(route.durationS)})
                    </Tooltip>
                  </Polyline>

                  {/* Midpoint badge marker */}
                  <Marker
                    position={midPoint}
                    icon={divIcon(
                      `<div class="map-pin" style="background:${statusColor};padding:0 6px;border-radius:12px;font-size:10px;height:20px;display:inline-flex;align-items:center;gap:3px;box-shadow:0 2px 6px rgba(0,0,0,0.35);border:1.5px solid #fff;">
                        <span>⚡ ${formatDistance(route.distanceM)}</span>
                      </div>`,
                      [75, 20],
                    )}
                  >
                    <Tooltip direction="top">
                      Shortest path: {formatDistance(route.distanceM)} (~{formatDuration(route.durationS)})
                    </Tooltip>
                  </Marker>
                </div>
              )
            })}
          </>
        )}
        {children}
      </MapContainer>

      <div className="absolute top-3 right-3 z-[1000] rounded-lg bg-white/95 p-2 text-xs shadow ring-1 ring-slate-200">
        {layers.map((l) => (
          <label key={l} className="flex cursor-pointer items-center gap-1.5 px-1 py-0.5 capitalize">
            <input
              type="checkbox"
              checked={visible.has(l)}
              onChange={(e) =>
                setVisible((prev) => {
                  const next = new Set(prev)
                  if (e.target.checked) next.add(l)
                  else next.delete(l)
                  return next
                })
              }
            />
            {l === 'sos' ? 'Open SOS' : l === 'routes' ? 'Evac Routes' : l}
          </label>
        ))}
      </div>

      {showLegend && layers.includes('people') && (
        <div className="absolute bottom-3 left-3 z-[1000] max-w-[16rem] rounded-lg bg-white/95 p-2.5 text-[11px] shadow ring-1 ring-slate-200">
          <div className="grid grid-cols-2 gap-x-3 gap-y-0.5">
            {(['SOS', 'UNKNOWN', 'AT_RISK', 'RESCUE_ASSIGNED', 'RESCUED', 'CHECKED_IN_SAFE', 'IN_SHELTER', 'CONFIRMED_SAFE'] as const).map((s) => (
              <div key={s} className="flex items-center gap-1.5">
                <span className="size-2.5 rounded-full" style={{ background: STATE_META[s].color }} />
                {STATE_META[s].label}
              </div>
            ))}
          </div>
          <div className="mt-1.5 flex gap-3 border-t border-slate-100 pt-1.5 text-slate-600">
            <span className="flex items-center gap-1">
              <span className="size-2.5 rounded-full border-2 border-white bg-slate-600 ring-1 ring-slate-400" />
              Live
            </span>
            <span className="flex items-center gap-1">
              <span className="size-2.5 rounded-full border border-dashed border-slate-600 bg-slate-400/60" />
              Last ping
            </span>
            <span className="flex items-center gap-1">
              <span className="size-2.5 rounded-full border border-dashed border-slate-600" />
              Address
            </span>
          </div>
          {people.data && 'withoutLocation' in people.data && (people.data as { withoutLocation?: number }).withoutLocation ? (
            <div className="mt-1 text-amber-700">{(people.data as { withoutLocation?: number }).withoutLocation} people have no location</div>
          ) : null}
        </div>
      )}
    </div>
  )
}
