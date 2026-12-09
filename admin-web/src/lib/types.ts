export type Role = 'ADMIN' | 'RESCUE' | 'SHELTER'

export interface Staff {
  staffId: string
  username: string
  role: Role
  name: string
  teamId: string | null
  shelterId: string | null
}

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
  | 'CONFIRMED_SAFE'

export type Confidence = 'LIVE' | 'STALE' | 'ADDRESS'
export type Tier = 'GREEN' | 'YELLOW' | 'ORANGE' | 'RED'
export type Hazard = 'FLOOD' | 'LANDSLIDE' | 'CYCLONE'

export interface Headcount {
  total: number
  onboarded: number
  not_onboarded: number
  registered: number
  at_risk: number
  checked_in_safe: number
  unknown: number
  sos: number
  located: number
  rescue_assigned: number
  rescued: number
  in_shelter: number
  confirmed_safe: number
  unaccounted: number
  unaccounted_vulnerable: number
}

export interface Incident {
  id: string
  name: string
  hazardType: Hazard
  description: string | null
  status: 'DRAFT' | 'ACTIVE' | 'CLOSED'
  silenceMinutes: number
  activatedAt: string | null
  closedAt: string | null
  createdAt: string
  zones: Array<{ id: string; name: string; hazardType: Hazard }>
  headcount: Headcount
}

export interface MapPerson {
  id: string
  fullName: string
  age: number | null
  gender: string | null
  state: PersonState
  confidence: Confidence
  vulnerabilities: string[]
  onboarded: boolean
  phone: string | null
  householdCode: string
  address: string
  shelterName: string | null
  priority: number
  unaccounted: boolean
  lastContactAt: string | null
  lastLocationAt: string | null
}

export interface GeoFeature<P> {
  type: 'Feature'
  id: string
  geometry: { type: string; coordinates: unknown }
  properties: P
}

export interface FeatureCollection<P> {
  type: 'FeatureCollection'
  features: Array<GeoFeature<P>>
}

export interface ZoneProps {
  id: string
  name: string
  hazardType: Hazard
  description: string | null
  riverDangerLevelM: number | null
  slopeDeg: number | null
  households: number
  persons: number
  riskTier: Tier | null
  riskScore: number | null
  riskReason: string | null
  riskComputedAt: string | null
}

export interface Shelter {
  id: string
  name: string
  address: string | null
  location: { lat: number; lng: number }
  capacity: number
  occupancy: number
  available: number
  hasMedic: boolean
  hasColdStorage: boolean
  roadAccess: boolean
  facilities: string[]
  contactPhone: string | null
  status: string
}

export interface Team {
  id: string
  name: string
  teamType: string
  membersCount: number
  phone: string | null
  capabilities: string[]
  status: 'AVAILABLE' | 'BUSY' | 'OFFLINE'
  lat: number | null
  lng: number | null
  assignmentId: string | null
  assignmentStatus: string | null
  sosId: string | null
}

export interface QueuePerson {
  id: string
  fullName: string
  age: number | null
  state: PersonState
  vulnerabilities: string[]
  phone: string | null
}

export interface QueueItem {
  id: string
  incidentId: string | null
  needCode: string
  urgency: number
  message: string | null
  peopleCount: number | null
  reportCount: number
  channel: string
  status: string
  locationConfidence: Confidence | null
  lat: number | null
  lng: number | null
  reporterPhone: string | null
  aiNeedCode: string | null
  aiUrgency: number | null
  aiSummary: string | null
  aiSource: string | null
  possibleDuplicateOf: string | null
  duplicateReason: string | null
  createdAt: string
  people: QueuePerson[]
  priority: number
  suggestedTeamId: string | null
  suggestedTeamName: string | null
  suggestedTeamDistanceM: number | null
}

export interface Assignment {
  id: string
  status: 'ASSIGNED' | 'EN_ROUTE' | 'ON_SITE' | 'EVACUATED' | 'FAILED'
  note: string | null
  createdAt: string
  updatedAt: string
  teamId: string
  teamName: string
  teamLat?: number | null
  teamLng?: number | null
  sosId: string
  needCode: string
  urgency: number
  message: string | null
  aiSummary: string | null
  lat: number | null
  lng: number | null
  locationConfidence: Confidence | null
  people: QueuePerson[] | null
}

export interface Alert {
  id: string
  zoneId: string | null
  zoneName: string | null
  hazardType: Hazard | null
  tier: Tier
  kind: string
  audience: 'ADMINS' | 'CITIZENS'
  title: string
  message: string
  reason: string
  status: 'STANDBY' | 'PENDING_APPROVAL' | 'SENT' | 'REJECTED'
  createdBy: string | null
  approvedBy: string | null
  approvedAt: string | null
  sentAt: string | null
  recipientsCount: number | null
  createdAt: string
}

export interface UnaccountedPerson {
  id: string
  fullName: string
  age: number | null
  gender: string | null
  phone: string | null
  state: PersonState
  vulnerabilities: string[]
  onboarded: boolean
  priority: number
  householdCode: string
  address: string
  ward: string | null
  lastContactAt: string | null
  minutesSilent: number | null
  locationConfidence: Confidence
  lat: number | null
  lng: number | null
  openSosId: string | null
}

export interface PersonEvent {
  id: number
  personId?: string
  person_id?: string
  fullName?: string
  fromState: PersonState | null
  toState: PersonState
  source: string
  actor: string | null
  note: string | null
  createdAt: string
}

export interface SearchPerson {
  id: string
  fullName: string
  age: number | null
  gender: string | null
  phone: string | null
  idLast4: string | null
  state: PersonState
  vulnerabilities: string[]
  householdCode: string
  address: string
  shelterName: string | null
}

export interface FaceCandidate {
  personId: string
  fullName: string
  age: number | null
  householdCode: string
  state: PersonState
  distance: number
  isMatch: boolean
}
