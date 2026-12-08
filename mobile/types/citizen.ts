/**
 * Citizen-facing domain types. These mirror the backend contracts in
 * server/src/routes/{me,persons,sos,family,shelters}.ts and server/src/lib/domain.ts.
 */

export type PersonState =
  | 'REGISTERED'
  | 'AT_RISK'
  | 'CHECKED_IN_SAFE'
  | 'UNKNOWN'
  | 'SOS'
  | 'LOCATED'
  | 'RESCUE_ASSIGNED'
  | 'RESCUED'
  | 'IN_SHELTER'
  | 'CONFIRMED_SAFE';

export type RiskTier = 'GREEN' | 'YELLOW' | 'ORANGE' | 'RED';

export type HazardType = 'FLOOD' | 'LANDSLIDE' | 'CYCLONE';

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
export type Vulnerability = (typeof VULNERABILITIES)[number];

export interface LatLng {
  lat: number;
  lng: number;
  accuracy?: number;
}

/** `person` in GET /api/me/status and the `my_status` socket event. */
export interface PersonStatus {
  personId: string;
  fullName: string;
  state: PersonState;
  statusText: string;
  shelterName: string | null;
  incidentId: string | null;
  lastContactAt: string | null;
  updatedAt?: string;
}

export interface HouseholdMemberStatus {
  id: string;
  fullName: string;
  relationship: string | null;
  age: number | null;
  state: PersonState;
  statusText: string;
  vulnerabilities: string[];
  isMe: boolean;
}

export interface IncidentSummary {
  id: string;
  name: string;
  hazardType: HazardType | string;
  status: string;
  activatedAt?: string;
}

export type AssignmentStatus = 'ASSIGNED' | 'EN_ROUTE' | 'ON_SITE' | string;

export interface OpenSos {
  id: string;
  status: 'OPEN' | 'ASSIGNED' | string;
  needCode: NeedCode | string | null;
  urgency: number | null;
  reportCount: number;
  createdAt?: string;
  assignmentStatus: AssignmentStatus | null;
  teamName: string | null;
}

export interface NearbyShelter {
  id: string;
  name: string;
  address: string | null;
  lat: number;
  lng: number;
  capacity: number;
  available: number;
  hasMedic: boolean;
  distanceM: number | null;
}

export interface ZoneRisk {
  id: string;
  name: string;
  hazardType: HazardType | string;
  riskTier: RiskTier | null;
}

export interface MeStatus {
  linked: boolean;
  person: PersonStatus | null;
  household: HouseholdMemberStatus[];
  incident: IncidentSummary | null;
  openSos: OpenSos[];
  shelters: NearbyShelter[];
  zones: ZoneRisk[];
}

export interface CitizenAlert {
  id: string;
  tier: RiskTier;
  kind: 'ADVISORY' | 'EVACUATION' | 'MANUAL' | string;
  title: string;
  message: string;
  reason: string | null;
  zoneName: string | null;
  hazardType?: HazardType | string | null;
  incidentId?: string | null;
  sentAt: string | null;
  createdAt?: string;
}

/** Response of POST /api/persons/:id/safe */
export interface SafeResponse {
  changed: boolean;
  state: PersonState;
  message: string;
  status?: PersonStatus;
}

export interface SosRequest {
  clientUuid: string;
  personIds?: string[];
  needCode?: NeedCode;
  urgency?: number;
  message?: string;
  peopleCount?: number;
  location?: LatLng | null;
  clientCreatedAt?: string;
}

export interface SosRecord {
  id: string;
  clientUuid: string;
  status: string;
  needCode: string | null;
  urgency: number | null;
  reportCount: number;
  coveredPersonIds: string[];
  location: LatLng | null;
  locationConfidence: string | null;
  createdAt: string;
}

/** Response of POST /api/sos */
export interface SosResponse {
  sos: SosRecord;
  replay: boolean;
  merged: boolean;
  mergedReportId?: string;
  transitioned?: string[];
  skipped: Array<{ personId: string; state: PersonState }>;
}

/** A relative who has authorised this phone to see their status. */
export interface LinkedPerson {
  personId: string;
  fullName: string;
  relation: string | null;
  state: PersonState;
  statusText: string;
  shelterName: string | null;
  inActiveIncident?: boolean;
  updatedAt: string | null;
}

/** A phone number authorised to see a member of my household. */
export interface FamilyLink {
  id: string;
  personId: string;
  personName: string;
  relativePhone: string;
  relation: string | null;
  verifiedAt: string | null;
  createdAt?: string;
}

export interface PublicShelter {
  id: string;
  name: string;
  address: string | null;
  location: LatLng | null;
  capacity: number;
  available: number;
  status: 'OPEN' | 'FULL' | 'CLOSED' | string;
  hasMedic: boolean;
  facilities: string[];
  contactPhone: string | null;
}
