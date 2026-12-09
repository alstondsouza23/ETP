import type { Confidence, PersonState, Tier } from './types'

export const STATE_META: Record<PersonState, { label: string; color: string; badge: string; unaccounted: boolean }> = {
  REGISTERED: { label: 'Registered', color: '#94a3b8', badge: 'bg-slate-100 text-slate-700 ring-slate-300', unaccounted: false },
  AT_RISK: { label: 'At risk', color: '#f59e0b', badge: 'bg-amber-100 text-amber-800 ring-amber-300', unaccounted: true },
  UNKNOWN: { label: 'Unknown (silent)', color: '#9333ea', badge: 'bg-purple-100 text-purple-800 ring-purple-300', unaccounted: true },
  SOS: { label: 'SOS', color: '#dc2626', badge: 'bg-red-100 text-red-800 ring-red-300', unaccounted: true },
  LOCATED: { label: 'Located', color: '#ea580c', badge: 'bg-orange-100 text-orange-800 ring-orange-300', unaccounted: true },
  RESCUE_ASSIGNED: { label: 'Team assigned', color: '#2563eb', badge: 'bg-blue-100 text-blue-800 ring-blue-300', unaccounted: true },
  RESCUED: { label: 'Rescued', color: '#4f46e5', badge: 'bg-indigo-100 text-indigo-800 ring-indigo-300', unaccounted: true },
  CHECKED_IN_SAFE: { label: 'Self-reported safe', color: '#14b8a6', badge: 'bg-teal-100 text-teal-800 ring-teal-300', unaccounted: false },
  IN_SHELTER: { label: 'In shelter', color: '#16a34a', badge: 'bg-green-100 text-green-800 ring-green-300', unaccounted: false },
  CONFIRMED_SAFE: { label: 'Confirmed safe', color: '#047857', badge: 'bg-emerald-100 text-emerald-800 ring-emerald-300', unaccounted: false },
}

export const STATE_ORDER: PersonState[] = [
  'SOS',
  'UNKNOWN',
  'LOCATED',
  'RESCUE_ASSIGNED',
  'RESCUED',
  'AT_RISK',
  'CHECKED_IN_SAFE',
  'IN_SHELTER',
  'CONFIRMED_SAFE',
  'REGISTERED',
]

export const TIER_META: Record<Tier, { label: string; color: string; badge: string }> = {
  GREEN: { label: 'Green', color: '#16a34a', badge: 'bg-green-100 text-green-800 ring-green-300' },
  YELLOW: { label: 'Yellow', color: '#ca8a04', badge: 'bg-yellow-100 text-yellow-800 ring-yellow-300' },
  ORANGE: { label: 'Orange', color: '#ea580c', badge: 'bg-orange-100 text-orange-800 ring-orange-300' },
  RED: { label: 'Red', color: '#dc2626', badge: 'bg-red-100 text-red-800 ring-red-300' },
}

export const CONFIDENCE_META: Record<Confidence, { label: string; hint: string }> = {
  LIVE: { label: 'Live GPS', hint: 'Recent GPS fix or checked in at a known place' },
  STALE: { label: 'Last ping', hint: 'Older GPS fix; the person may have moved' },
  ADDRESS: { label: 'Home address', hint: 'No GPS; registered household address' },
}

export const NEED_LABEL: Record<string, string> = {
  RESCUE: 'Rescue',
  TRAPPED: 'Trapped',
  MEDICAL: 'Medical',
  FOOD_WATER: 'Food / water',
  SHELTER: 'Shelter',
  FIRE: 'Fire',
  OTHER: 'Other',
}

export const VULN_LABEL: Record<string, string> = {
  ELDERLY: 'Elderly',
  DIABETES: 'Diabetes',
  DISABILITY: 'Disability',
  MOBILITY: 'Mobility',
  PREGNANT: 'Pregnant',
  INFANT: 'Infant',
  CHRONIC_ILLNESS: 'Chronic illness',
}

export function timeAgo(iso: string | null | undefined): string {
  if (!iso) return 'never'
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000)
  if (s < 10) return 'just now'
  if (s < 60) return `${s}s ago`
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} h ago`
  return `${Math.round(h / 24)} d ago`
}

export function clock(iso: string | null | undefined): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
}

export function dateTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

export function distance(m: number | null | undefined): string {
  if (m == null) return '—'
  return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`
}

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ')
}
