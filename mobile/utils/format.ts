import { Linking, Platform } from 'react-native';

import type { LatLng } from '@/types/citizen';

/** "just now", "5 min ago", "3 h ago", "2 days ago". */
export function timeAgo(iso: string | number | null | undefined, now = Date.now()): string {
  if (iso == null) return 'unknown';
  const t = typeof iso === 'number' ? iso : Date.parse(iso);
  if (!Number.isFinite(t)) return 'unknown';
  const sec = Math.max(0, Math.round((now - t) / 1000));
  if (sec < 45) return 'just now';
  const min = Math.round(sec / 60);
  if (min < 60) return `${min} min ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr} h ago`;
  const days = Math.round(hr / 24);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}

export function greeting(date = new Date()): string {
  const h = date.getHours();
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}

/** Great-circle distance in metres. */
export function distanceMeters(a: LatLng, b: LatLng): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function formatDistance(m: number | null | undefined): string | null {
  if (m == null || !Number.isFinite(m)) return null;
  if (m < 1000) return `${Math.round(m / 10) * 10} m`;
  return `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} km`;
}

export function formatPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    return `+91 ${digits.slice(2, 7)} ${digits.slice(7)}`;
  }
  return phone;
}

export function formatCoords(loc: LatLng): string {
  return `${loc.lat.toFixed(5)}, ${loc.lng.toFixed(5)}`;
}

/** Open turn-by-turn directions in the platform's maps app (or Google Maps on web). */
export async function openInMaps(loc: LatLng, label: string): Promise<void> {
  const q = encodeURIComponent(label);
  const web = `https://www.google.com/maps/dir/?api=1&destination=${loc.lat},${loc.lng}`;
  const url =
    Platform.OS === 'ios'
      ? `http://maps.apple.com/?daddr=${loc.lat},${loc.lng}&q=${q}`
      : Platform.OS === 'android'
        ? `geo:${loc.lat},${loc.lng}?q=${loc.lat},${loc.lng}(${q})`
        : web;
  try {
    await Linking.openURL(url);
  } catch {
    try {
      await Linking.openURL(web);
    } catch {
      // nothing else to try
    }
  }
}

export async function callNumber(phone: string): Promise<void> {
  try {
    await Linking.openURL(`tel:${phone.replace(/\s/g, '')}`);
  } catch {
    // ignore: no dialer (e.g. desktop browser)
  }
}
