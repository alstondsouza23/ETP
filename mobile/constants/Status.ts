/**
 * Plain-language labels and colours for registry states, needs, risk tiers and vulnerabilities.
 */
import { RiskTierColors } from './Colors';
import { icon, type SymbolName } from './Icons';
import type { NeedCode, OpenSos, PersonState, RiskTier, Vulnerability } from '@/types/citizen';

export type BadgeVariant = 'safe' | 'danger' | 'warning' | 'unknown' | 'info';

export const PERSON_STATE_BADGE: Record<PersonState, { variant: BadgeVariant; label: string }> = {
  REGISTERED: { variant: 'info', label: 'No emergency' },
  AT_RISK: { variant: 'warning', label: 'At risk' },
  CHECKED_IN_SAFE: { variant: 'safe', label: 'Safe (self-reported)' },
  UNKNOWN: { variant: 'danger', label: 'Not heard from' },
  SOS: { variant: 'danger', label: 'SOS sent' },
  LOCATED: { variant: 'danger', label: 'Located' },
  RESCUE_ASSIGNED: { variant: 'warning', label: 'Team on the way' },
  RESCUED: { variant: 'info', label: 'Rescued' },
  IN_SHELTER: { variant: 'safe', label: 'In shelter' },
  CONFIRMED_SAFE: { variant: 'safe', label: 'Confirmed safe' },
};

export function personStateBadge(state: string | null | undefined): { variant: BadgeVariant; label: string } {
  return (state && PERSON_STATE_BADGE[state as PersonState]) || { variant: 'unknown', label: 'Unknown' };
}

/** States from which tapping "I'm Safe" makes sense (the server still has the final say). */
export function canMarkSafe(state: string | null | undefined): boolean {
  return state === 'AT_RISK' || state === 'UNKNOWN' || state === 'SOS' || state === 'LOCATED';
}

export function isSafeState(state: string | null | undefined): boolean {
  return state === 'CHECKED_IN_SAFE' || state === 'IN_SHELTER' || state === 'CONFIRMED_SAFE';
}

export const NEED_OPTIONS: Array<{ code: NeedCode; label: string; hint: string; icon: SymbolName }> = [
  { code: 'RESCUE', label: 'Need rescue', hint: 'Water rising, cannot leave safely', icon: icon('lifepreserver.fill', 'support', 'support') },
  { code: 'TRAPPED', label: 'Trapped', hint: 'Stuck in a building, vehicle or debris', icon: icon('figure.wave', 'accessibility_new', 'accessibility_new') },
  { code: 'MEDICAL', label: 'Medical emergency', hint: 'Injury, illness, medicines needed', icon: icon('cross.case.fill', 'local_hospital', 'local_hospital') },
  { code: 'FOOD_WATER', label: 'Food / water', hint: 'No safe drinking water or food', icon: icon('drop.fill', 'water_drop', 'water_drop') },
  { code: 'SHELTER', label: 'Need shelter', hint: 'Home unsafe, nowhere to stay', icon: icon('house.fill', 'home', 'home') },
  { code: 'FIRE', label: 'Fire', hint: 'Fire or electrical hazard', icon: icon('flame.fill', 'local_fire_department', 'local_fire_department') },
  { code: 'OTHER', label: 'Other', hint: 'Describe it in the message', icon: icon('exclamationmark.triangle.fill', 'warning', 'warning') },
];

export function needLabel(code: string | null | undefined): string {
  return NEED_OPTIONS.find((n) => n.code === code)?.label ?? 'Help needed';
}

export const VULNERABILITY_LABELS: Record<Vulnerability, string> = {
  ELDERLY: 'Elderly',
  DIABETES: 'Diabetes',
  DISABILITY: 'Disability',
  MOBILITY: 'Limited mobility',
  PREGNANT: 'Pregnant',
  INFANT: 'Infant',
  CHRONIC_ILLNESS: 'Chronic illness',
};

export function vulnerabilityLabel(v: string): string {
  return VULNERABILITY_LABELS[v as Vulnerability] ?? v.replace(/_/g, ' ').toLowerCase();
}

export function riskTierStyle(tier: string | null | undefined) {
  return (tier && RiskTierColors[tier as RiskTier]) || { fg: '#64748B', bg: '#F1F5F9', label: 'Not assessed' };
}

export function hazardLabel(h: string | null | undefined): string {
  switch (h) {
    case 'FLOOD':
      return 'Flood';
    case 'LANDSLIDE':
      return 'Landslide';
    case 'CYCLONE':
      return 'Cyclone';
    default:
      return h ? h.charAt(0) + h.slice(1).toLowerCase() : 'Hazard';
  }
}

/** "NDRF Team Alpha is on the way" style sentence for an open SOS. */
export function sosProgressText(sos: OpenSos): string {
  if (sos.teamName) {
    switch (sos.assignmentStatus) {
      case 'EN_ROUTE':
        return `${sos.teamName} is on the way`;
      case 'ON_SITE':
        return `${sos.teamName} has reached your location`;
      default:
        return `${sos.teamName} has been assigned to help you`;
    }
  }
  return sos.status === 'ASSIGNED'
    ? 'A rescue team has been assigned'
    : 'Received by the control room. Waiting for a rescue team';
}
