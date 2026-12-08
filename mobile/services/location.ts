/**
 * Foreground location helpers (expo-location, works in Expo Go and on web).
 * None of these throw: callers get `null` when location is unavailable.
 */
import * as Location from 'expo-location';

import type { LatLng } from '@/types/citizen';

export type LocationPermission = 'granted' | 'denied' | 'undetermined' | 'unavailable';

function toLatLng(obj: Location.LocationObject): LatLng {
  return {
    lat: obj.coords.latitude,
    lng: obj.coords.longitude,
    accuracy: obj.coords.accuracy ?? undefined,
  };
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      }
    );
  });
}

export async function getLocationPermission(): Promise<LocationPermission> {
  try {
    const res = await Location.getForegroundPermissionsAsync();
    return res.granted ? 'granted' : res.status === 'denied' ? 'denied' : 'undetermined';
  } catch {
    return 'unavailable';
  }
}

export async function requestLocationPermission(): Promise<LocationPermission> {
  try {
    const res = await Location.requestForegroundPermissionsAsync();
    return res.granted ? 'granted' : res.status === 'denied' ? 'denied' : 'undetermined';
  } catch {
    return 'unavailable';
  }
}

/**
 * Current position. By default only uses location if permission was already granted
 * (pass `request: true` to ask). Falls back to the last known fix when a fresh one is slow.
 */
export async function getCurrentLocation(
  opts: { request?: boolean; timeoutMs?: number } = {}
): Promise<LatLng | null> {
  const { request = false, timeoutMs = 8000 } = opts;
  const permission = request ? await requestLocationPermission() : await getLocationPermission();
  if (permission !== 'granted') return null;

  const fresh = await withTimeout(
    Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
    timeoutMs
  );
  if (fresh) return toLatLng(fresh);

  const last = await withTimeout(Location.getLastKnownPositionAsync({ maxAge: 10 * 60 * 1000 }), 2000);
  return last ? toLatLng(last) : null;
}

/** Live position updates while a screen is open. Returns a cleanup function. */
export async function watchLocation(
  onUpdate: (loc: LatLng) => void,
  onError?: (message: string) => void
): Promise<() => void> {
  try {
    const sub = await Location.watchPositionAsync(
      { accuracy: Location.Accuracy.High, distanceInterval: 10, timeInterval: 5000 },
      (obj) => onUpdate(toLatLng(obj)),
      (reason) => onError?.(typeof reason === 'string' ? reason : 'Location unavailable')
    );
    return () => sub.remove();
  } catch (err) {
    onError?.(err instanceof Error ? err.message : 'Location unavailable');
    return () => {};
  }
}
