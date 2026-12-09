import { z } from 'zod';

export const PERSON_STATES = [
  'REGISTERED',
  'AT_RISK',
  'CHECKED_IN_SAFE',
  'UNKNOWN',
  'SOS',
  'LOCATED',
  'RESCUE_ASSIGNED',
  'RESCUED',
  'IN_SHELTER',
  'CONFIRMED_SAFE',
] as const;
export type PersonState = (typeof PERSON_STATES)[number];

export const UNACCOUNTED_STATES: PersonState[] = [
  'AT_RISK',
  'UNKNOWN',
  'SOS',
  'LOCATED',
  'RESCUE_ASSIGNED',
  'RESCUED',
];

export const HAZARD_TYPES = ['FLOOD', 'LANDSLIDE', 'CYCLONE'] as const;
export type HazardType = (typeof HAZARD_TYPES)[number];

export const RISK_TIERS = ['GREEN', 'YELLOW', 'ORANGE', 'RED'] as const;
export type RiskTier = (typeof RISK_TIERS)[number];

export const NEED_CODES = ['RESCUE', 'TRAPPED', 'MEDICAL', 'FOOD_WATER', 'SHELTER', 'FIRE', 'OTHER'] as const;
export type NeedCode = (typeof NEED_CODES)[number];

export const VULNERABILITIES = [
  'ELDERLY',
  'DIABETES',
  'DISABILITY',
  'MOBILITY',
  'PREGNANT',
  'INFANT',
  'CHRONIC_ILLNESS',
] as const;

export const LatLngSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracy: z.number().nonnegative().optional(),
});
export type LatLng = z.infer<typeof LatLngSchema>;

/**
 * Any 8-4-4-4-12 hex id (PostgreSQL's uuid type). Zod's .uuid() enforces RFC
 * version bits, which rejects fixed seed ids such as 40000000-0000-0000-0000-000000000001.
 */
export function zUuid(message = 'Invalid id') {
  return z.string().regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/, message);
}

export const UuidSchema = zUuid();

/** Plain-language status shown to citizens and families. Never includes coordinates. */
export function plainStatus(state: PersonState, shelterName?: string | null): string {
  switch (state) {
    case 'REGISTERED':
      return 'No active emergency in their area';
    case 'AT_RISK':
      return 'In an affected area, not yet checked in';
    case 'CHECKED_IN_SAFE':
      return 'Reported themselves safe';
    case 'UNKNOWN':
      return 'Not heard from yet. Authorities are trying to reach them';
    case 'SOS':
      return 'Has asked for help. Rescue teams have been notified';
    case 'LOCATED':
      return 'Location found. Rescue is being arranged';
    case 'RESCUE_ASSIGNED':
      return 'A rescue team is on the way';
    case 'RESCUED':
      return 'Rescued and being taken to safety';
    case 'IN_SHELTER':
      return shelterName ? `Safe at a shelter (${shelterName})` : 'Safe at a shelter';
    case 'CONFIRMED_SAFE':
      return 'Confirmed safe by officials';
    default:
      return 'Status unavailable';
  }
}

/** SQL fragment building a point from $lng/$lat parameters. */
export const POINT_SQL = (lngParam: string, latParam: string) =>
  `ST_SetSRID(ST_MakePoint(${lngParam}, ${latParam}), 4326)`;

/** Normalise Indian phone numbers to E.164 (+91XXXXXXXXXX). */
export function normalizePhone(input: string): string {
  const trimmed = input.trim();
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 12 && digits.startsWith('91')) return `+${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return `+91${digits.slice(1)}`;
  if (trimmed.startsWith('+')) return `+${digits}`;
  return `+91${digits.slice(-10)}`;
}
