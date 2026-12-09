/**
 * Shortest Path Routing Utility for Evacuation Teams and SOS Locations
 *
 * Resolves the optimal route from an evacuation team to an SOS report location:
 * 1. Uses OSRM (Open Source Routing Machine) on OpenStreetMap roads for real driving navigation.
 * 2. Seamlessly falls back to Geodesic Great-Circle Shortest Path with intermediate waypoints
 *    if offline, firewalled, or during network disruptions.
 * 3. In-memory caching for zero-latency re-renders.
 */

export interface ShortestRoute {
  waypoints: [number, number][] // [lat, lng]
  distanceM: number
  durationS: number
  source: 'ROAD_NETWORK' | 'DIRECT_SHORTEST_PATH'
}

const routeCache = new Map<string, ShortestRoute>()

/**
 * Calculates shortest path between two coordinate pairs.
 */
export async function getShortestPath(
  fromLat: number,
  fromLng: number,
  toLat: number,
  toLng: number
): Promise<ShortestRoute> {
  const cacheKey = `${fromLat.toFixed(5)},${fromLng.toFixed(5)}->${toLat.toFixed(5)},${toLng.toFixed(5)}`
  const cached = routeCache.get(cacheKey)
  if (cached) return cached

  // 1. Try real-world road graph shortest path via OSRM
  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${fromLng},${fromLat};${toLng},${toLat}?overview=full&geometries=geojson`
    const res = await fetch(url, { signal: AbortSignal.timeout(3500) })
    if (res.ok) {
      const data = (await res.json()) as {
        code: string
        routes?: Array<{
          distance: number
          duration: number
          geometry: { coordinates: [number, number][] }
        }>
      }
      if (data.code === 'Ok' && data.routes && data.routes[0]) {
        const r = data.routes[0]
        const waypoints = r.geometry.coordinates.map(([lng, lat]) => [lat, lng] as [number, number])
        const result: ShortestRoute = {
          waypoints,
          distanceM: Math.round(r.distance),
          durationS: Math.round(r.duration),
          source: 'ROAD_NETWORK',
        }
        routeCache.set(cacheKey, result)
        return result
      }
    }
  } catch {
    // Graceful fallback to geodesic direct path
  }

  // 2. Fallback: Geodesic Haversine Direct Shortest Path
  const rad = Math.PI / 180
  const dLat = (toLat - fromLat) * rad
  const dLng = (toLng - fromLng) * rad
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(fromLat * rad) * Math.cos(toLat * rad) * Math.sin(dLng / 2) * Math.sin(dLng / 2)
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
  const distanceM = Math.round(6371000 * c)

  // Discretize the line with 10 intermediate points for smooth curve/map rendering
  const steps = 10
  const waypoints: [number, number][] = []
  for (let i = 0; i <= steps; i++) {
    const frac = i / steps
    waypoints.push([fromLat + (toLat - fromLat) * frac, fromLng + (toLng - fromLng) * frac])
  }

  // Estimated emergency vehicle travel speed: ~35 km/h (9.7 m/s) in urban disaster scenario
  const durationS = Math.round(distanceM / 9.7)

  const fallbackResult: ShortestRoute = {
    waypoints,
    distanceM,
    durationS,
    source: 'DIRECT_SHORTEST_PATH',
  }
  routeCache.set(cacheKey, fallbackResult)
  return fallbackResult
}

export function formatDistance(meters: number): string {
  if (meters < 1000) return `${meters} m`
  return `${(meters / 1000).toFixed(1)} km`
}

export function formatDuration(seconds: number): string {
  if (seconds < 60) return '< 1 min'
  const mins = Math.round(seconds / 60)
  if (mins < 60) return `${mins} min${mins !== 1 ? 's' : ''}`
  const hrs = Math.floor(mins / 60)
  const remMins = mins % 60
  return `${hrs} hr${hrs !== 1 ? 's' : ''}${remMins > 0 ? ` ${remMins} min` : ''}`
}
