-- =============================================================================
-- 001_schema.sql — Abhedya core schema (Person Registry, incidents, SOS,
-- rescue, shelters, alerts, risk, face, mesh, audit).
--
-- PostgreSQL 16 + PostGIS. All geometries are EPSG:4326 (lon/lat).
-- Distances are computed with ::geography so they are in metres.
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- -----------------------------------------------------------------------------
-- Enumerations
-- -----------------------------------------------------------------------------
CREATE TYPE person_state AS ENUM (
  'REGISTERED',
  'AT_RISK',
  'CHECKED_IN_SAFE',
  'UNKNOWN',
  'SOS',
  'LOCATED',
  'RESCUE_ASSIGNED',
  'RESCUED',
  'IN_SHELTER',
  'CONFIRMED_SAFE'
);

CREATE TYPE location_confidence AS ENUM ('LIVE', 'STALE', 'ADDRESS');
CREATE TYPE hazard_type AS ENUM ('FLOOD', 'LANDSLIDE', 'CYCLONE');
CREATE TYPE staff_role AS ENUM ('ADMIN', 'RESCUE', 'SHELTER');
CREATE TYPE risk_tier AS ENUM ('GREEN', 'YELLOW', 'ORANGE', 'RED');

-- -----------------------------------------------------------------------------
-- Citizen authentication (OTP + JWT refresh rotation)
-- -----------------------------------------------------------------------------
CREATE TABLE users (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  phone_number           VARCHAR(20) UNIQUE NOT NULL,
  phone_verified         BOOLEAN NOT NULL DEFAULT FALSE,
  is_profile_complete    BOOLEAN NOT NULL DEFAULT FALSE,
  is_household_complete  BOOLEAN NOT NULL DEFAULT FALSE,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Preferences and emergency contact. Identity (name/age/gender) lives on persons
-- once the user is linked to a registry entry, but is mirrored here so that
-- relatives who are not in a disaster-prone registry can still use the app.
CREATE TABLE user_profiles (
  user_id                     UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  full_name                   VARCHAR(150) NOT NULL,
  age                         INTEGER CHECK (age > 0 AND age <= 125),
  date_of_birth               DATE,
  gender                      VARCHAR(30),
  preferred_language          VARCHAR(50) NOT NULL DEFAULT 'English',
  emergency_contact_name      VARCHAR(150),
  emergency_contact_phone     VARCHAR(20),
  emergency_contact_relation  VARCHAR(50),
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE otp_verifications (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  phone_number  VARCHAR(20) NOT NULL,
  otp_hash      VARCHAR(255) NOT NULL,
  expires_at    TIMESTAMPTZ NOT NULL,
  consumed      BOOLEAN NOT NULL DEFAULT FALSE,
  attempts      INTEGER NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_otp_phone_created ON otp_verifications (phone_number, created_at DESC);

CREATE TABLE refresh_tokens (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  VARCHAR(255) NOT NULL,
  revoked     BOOLEAN NOT NULL DEFAULT FALSE,
  expires_at  TIMESTAMPTZ NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_refresh_tokens_user ON refresh_tokens (user_id);
CREATE INDEX idx_refresh_tokens_hash ON refresh_tokens (token_hash);

-- -----------------------------------------------------------------------------
-- Hazard zones and the Person Registry
-- -----------------------------------------------------------------------------
CREATE TABLE zones (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name                  VARCHAR(150) NOT NULL,
  hazard_type           hazard_type NOT NULL,
  geom                  geometry(MultiPolygon, 4326) NOT NULL,
  description           TEXT,
  -- Static terrain/hydrology attributes used as model features.
  river_danger_level_m  NUMERIC(6, 2),
  slope_deg             NUMERIC(5, 2),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_zones_geom ON zones USING GIST (geom);

CREATE TABLE households (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  household_code   VARCHAR(50) UNIQUE NOT NULL,
  address          TEXT NOT NULL,
  ward             VARCHAR(100),
  village          VARCHAR(100),
  district         VARCHAR(100),
  state            VARCHAR(100),
  pin_code         VARCHAR(10),
  geom             geometry(Point, 4326),
  source           VARCHAR(20) NOT NULL DEFAULT 'PANCHAYAT'
                   CHECK (source IN ('PANCHAYAT', 'SELF_REPORTED')),
  primary_user_id  UUID REFERENCES users(id) ON DELETE SET NULL,
  verified         BOOLEAN NOT NULL DEFAULT FALSE,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_households_geom ON households USING GIST (geom);
CREATE INDEX idx_households_primary_user ON households (primary_user_id);

-- A household can sit inside overlapping zones (e.g. flood and landslide).
CREATE TABLE household_zones (
  household_id  UUID NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  zone_id       UUID NOT NULL REFERENCES zones(id) ON DELETE CASCADE,
  PRIMARY KEY (household_id, zone_id)
);
CREATE INDEX idx_household_zones_zone ON household_zones (zone_id);

CREATE TABLE persons (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id         UUID NOT NULL REFERENCES households(id) ON DELETE RESTRICT,
  full_name            VARCHAR(150) NOT NULL,
  age                  INTEGER CHECK (age >= 0 AND age <= 125),
  gender               VARCHAR(30),
  phone                VARCHAR(20),
  -- Never store a full Aadhaar/ID number. Only the last four digits.
  id_last4             CHAR(4) CHECK (id_last4 ~ '^[0-9]{4}$'),
  relationship         VARCHAR(50),
  vulnerabilities      TEXT[] NOT NULL DEFAULT '{}',
  state                person_state NOT NULL DEFAULT 'REGISTERED',
  last_contact_at      TIMESTAMPTZ,
  last_location        geometry(Point, 4326),
  last_location_at     TIMESTAMPTZ,
  location_confidence  location_confidence NOT NULL DEFAULT 'ADDRESS',
  onboarded            BOOLEAN NOT NULL DEFAULT FALSE,
  user_id              UUID UNIQUE REFERENCES users(id) ON DELETE SET NULL,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX uq_persons_household_name ON persons (household_id, lower(full_name));
CREATE INDEX idx_persons_phone ON persons (phone);
CREATE INDEX idx_persons_state ON persons (state);
CREATE INDEX idx_persons_household ON persons (household_id);

-- A relative's phone number linked to a person. verified_at is set once that
-- phone number completes OTP verification (proving ownership).
CREATE TABLE family_links (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id          UUID NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
  relative_phone     VARCHAR(20) NOT NULL,
  relation           VARCHAR(50),
  added_by_user_id   UUID REFERENCES users(id) ON DELETE SET NULL,
  verified_at        TIMESTAMPTZ,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (person_id, relative_phone)
);
CREATE INDEX idx_family_links_phone ON family_links (relative_phone);

-- -----------------------------------------------------------------------------
-- Incidents and the state machine
-- -----------------------------------------------------------------------------
CREATE TABLE incidents (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name             VARCHAR(150) NOT NULL,
  hazard_type      hazard_type NOT NULL,
  description      TEXT,
  status           VARCHAR(10) NOT NULL DEFAULT 'DRAFT'
                   CHECK (status IN ('DRAFT', 'ACTIVE', 'CLOSED')),
  silence_minutes  INTEGER NOT NULL DEFAULT 15 CHECK (silence_minutes > 0),
  activated_at     TIMESTAMPTZ,
  closed_at        TIMESTAMPTZ,
  created_by       VARCHAR(100),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE incident_zones (
  incident_id  UUID NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  zone_id      UUID NOT NULL REFERENCES zones(id) ON DELETE CASCADE,
  PRIMARY KEY (incident_id, zone_id)
);
CREATE INDEX idx_incident_zones_zone ON incident_zones (zone_id);

CREATE TABLE state_transitions (
  from_state  person_state NOT NULL,
  to_state    person_state NOT NULL,
  PRIMARY KEY (from_state, to_state),
  CHECK (from_state <> to_state)
);

-- Append-only event log (enforced by trigger in 002).
CREATE TABLE person_events (
  id           BIGSERIAL PRIMARY KEY,
  person_id    UUID NOT NULL REFERENCES persons(id) ON DELETE RESTRICT,
  incident_id  UUID REFERENCES incidents(id) ON DELETE SET NULL,
  from_state   person_state,
  to_state     person_state NOT NULL,
  source       VARCHAR(20) NOT NULL,
  actor        VARCHAR(150),
  location     geometry(Point, 4326),
  confidence   location_confidence,
  note         TEXT,
  metadata     JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_person_events_person ON person_events (person_id, created_at DESC);
CREATE INDEX idx_person_events_incident ON person_events (incident_id, created_at DESC);

-- -----------------------------------------------------------------------------
-- SOS, rescue teams and assignments
-- -----------------------------------------------------------------------------
CREATE TABLE sos_reports (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_uuid            UUID UNIQUE NOT NULL,
  incident_id            UUID REFERENCES incidents(id) ON DELETE SET NULL,
  reporter_person_id     UUID REFERENCES persons(id) ON DELETE SET NULL,
  reporter_phone         VARCHAR(20),
  covered_person_ids     UUID[] NOT NULL DEFAULT '{}',
  need_code              VARCHAR(30) NOT NULL DEFAULT 'RESCUE',
  urgency                SMALLINT NOT NULL DEFAULT 3 CHECK (urgency BETWEEN 1 AND 5),
  message                TEXT,
  people_count           INTEGER CHECK (people_count IS NULL OR people_count >= 0),
  location               geometry(Point, 4326),
  location_confidence    location_confidence,
  status                 VARCHAR(12) NOT NULL DEFAULT 'OPEN'
                         CHECK (status IN ('OPEN', 'ASSIGNED', 'RESOLVED', 'MERGED', 'CANCELLED')),
  merged_into            UUID REFERENCES sos_reports(id) ON DELETE SET NULL,
  report_count           INTEGER NOT NULL DEFAULT 1,
  channel                VARCHAR(10) NOT NULL DEFAULT 'APP'
                         CHECK (channel IN ('APP', 'MESH', 'SMS', 'ADMIN', 'API')),
  client_created_at      TIMESTAMPTZ,
  -- AI triage (LLM or rule-based fallback). Advisory only.
  ai_need_code           VARCHAR(30),
  ai_urgency             SMALLINT CHECK (ai_urgency IS NULL OR ai_urgency BETWEEN 1 AND 5),
  ai_summary             TEXT,
  ai_source              VARCHAR(10),
  possible_duplicate_of  UUID REFERENCES sos_reports(id) ON DELETE SET NULL,
  duplicate_reason       TEXT,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_sos_location ON sos_reports USING GIST (location);
CREATE INDEX idx_sos_status ON sos_reports (status, urgency DESC, created_at);
CREATE INDEX idx_sos_incident ON sos_reports (incident_id);
CREATE INDEX idx_sos_covered ON sos_reports USING GIN (covered_person_ids);

CREATE TABLE rescue_teams (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name            VARCHAR(100) UNIQUE NOT NULL,
  team_type       VARCHAR(50),
  members_count   INTEGER NOT NULL DEFAULT 4,
  phone           VARCHAR(20),
  capabilities    TEXT[] NOT NULL DEFAULT '{}',
  status          VARCHAR(10) NOT NULL DEFAULT 'AVAILABLE'
                  CHECK (status IN ('AVAILABLE', 'BUSY', 'OFFLINE')),
  base_location   geometry(Point, 4326),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE assignments (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sos_id        UUID NOT NULL REFERENCES sos_reports(id) ON DELETE CASCADE,
  team_id       UUID NOT NULL REFERENCES rescue_teams(id) ON DELETE CASCADE,
  status        VARCHAR(10) NOT NULL DEFAULT 'ASSIGNED'
                CHECK (status IN ('ASSIGNED', 'EN_ROUTE', 'ON_SITE', 'EVACUATED', 'FAILED')),
  assigned_by   VARCHAR(150),
  note          TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at  TIMESTAMPTZ
);
CREATE UNIQUE INDEX uq_assignment_active_team ON assignments (team_id)
  WHERE status IN ('ASSIGNED', 'EN_ROUTE', 'ON_SITE');
CREATE UNIQUE INDEX uq_assignment_active_sos ON assignments (sos_id)
  WHERE status IN ('ASSIGNED', 'EN_ROUTE', 'ON_SITE');

-- -----------------------------------------------------------------------------
-- Shelters
-- -----------------------------------------------------------------------------
CREATE TABLE shelters (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name              VARCHAR(150) UNIQUE NOT NULL,
  address           TEXT,
  geom              geometry(Point, 4326) NOT NULL,
  capacity          INTEGER NOT NULL CHECK (capacity > 0),
  has_medic         BOOLEAN NOT NULL DEFAULT FALSE,
  has_cold_storage  BOOLEAN NOT NULL DEFAULT FALSE,
  road_access       BOOLEAN NOT NULL DEFAULT TRUE,
  facilities        TEXT[] NOT NULL DEFAULT '{}',
  contact_phone     VARCHAR(20),
  status            VARCHAR(10) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'CLOSED')),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE shelter_checkins (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shelter_id      UUID NOT NULL REFERENCES shelters(id) ON DELETE CASCADE,
  person_id       UUID NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
  incident_id     UUID REFERENCES incidents(id) ON DELETE SET NULL,
  method          VARCHAR(10) NOT NULL CHECK (method IN ('FACE', 'QR', 'MANUAL')),
  confirmed_by    VARCHAR(150) NOT NULL,
  match_distance  REAL,
  note            TEXT,
  checked_in_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  checked_out_at  TIMESTAMPTZ
);
-- One active check-in per person.
CREATE UNIQUE INDEX uq_checkin_active_person ON shelter_checkins (person_id)
  WHERE checked_out_at IS NULL;
CREATE INDEX idx_checkins_shelter_active ON shelter_checkins (shelter_id)
  WHERE checked_out_at IS NULL;

-- -----------------------------------------------------------------------------
-- Biometrics: embeddings only, never photos. Consent + deletion date per row.
-- -----------------------------------------------------------------------------
CREATE TABLE face_embeddings (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id     UUID NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
  embedding     REAL[] NOT NULL CHECK (array_length(embedding, 1) = 128),
  consent_at    TIMESTAMPTZ NOT NULL,
  delete_after  TIMESTAMPTZ NOT NULL,
  enrolled_by   VARCHAR(150),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_face_person ON face_embeddings (person_id);
CREATE INDEX idx_face_delete_after ON face_embeddings (delete_after);

-- Family-submitted missing-person reports. The photo is converted to an
-- embedding on the coordinator's laptop; the photo itself is never uploaded.
CREATE TABLE missing_reports (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_name      VARCHAR(150),
  reporter_phone     VARCHAR(20) NOT NULL,
  person_id          UUID REFERENCES persons(id) ON DELETE SET NULL,
  missing_name       VARCHAR(150) NOT NULL,
  description        TEXT,
  embedding          REAL[] CHECK (embedding IS NULL OR array_length(embedding, 1) = 128),
  status             VARCHAR(10) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'MATCHED', 'CLOSED')),
  matched_person_id  UUID REFERENCES persons(id) ON DELETE SET NULL,
  consent_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  delete_after       TIMESTAMPTZ NOT NULL DEFAULT NOW() + INTERVAL '30 days',
  created_by         VARCHAR(150),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- -----------------------------------------------------------------------------
-- Risk scores and alerts
-- -----------------------------------------------------------------------------
CREATE TABLE risk_scores (
  id             BIGSERIAL PRIMARY KEY,
  zone_id        UUID NOT NULL REFERENCES zones(id) ON DELETE CASCADE,
  hazard_type    hazard_type NOT NULL,
  score          REAL NOT NULL CHECK (score >= 0 AND score <= 1),
  tier           risk_tier NOT NULL,
  features       JSONB NOT NULL DEFAULT '{}'::jsonb,
  reason         TEXT NOT NULL,
  model_version  VARCHAR(50),
  data_source    VARCHAR(20) NOT NULL DEFAULT 'LIVE' CHECK (data_source IN ('LIVE', 'SIMULATED', 'FALLBACK')),
  computed_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_risk_scores_zone ON risk_scores (zone_id, hazard_type, computed_at DESC);

CREATE TABLE alerts (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  zone_id           UUID REFERENCES zones(id) ON DELETE CASCADE,
  incident_id       UUID REFERENCES incidents(id) ON DELETE SET NULL,
  risk_score_id     BIGINT REFERENCES risk_scores(id) ON DELETE SET NULL,
  hazard_type       hazard_type,
  tier              risk_tier NOT NULL,
  kind              VARCHAR(12) NOT NULL
                    CHECK (kind IN ('STANDBY', 'ADVISORY', 'EVACUATION', 'MANUAL', 'ALL_CLEAR')),
  audience          VARCHAR(10) NOT NULL CHECK (audience IN ('ADMINS', 'CITIZENS')),
  title             VARCHAR(200) NOT NULL,
  message           TEXT NOT NULL,
  reason            TEXT NOT NULL,
  status            VARCHAR(20) NOT NULL
                    CHECK (status IN ('STANDBY', 'PENDING_APPROVAL', 'SENT', 'REJECTED')),
  created_by        VARCHAR(150),
  approved_by       VARCHAR(150),
  approved_at       TIMESTAMPTZ,
  sent_at           TIMESTAMPTZ,
  recipients_count  INTEGER,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_alerts_status ON alerts (status, created_at DESC);
CREATE INDEX idx_alerts_zone ON alerts (zone_id, created_at DESC);

-- -----------------------------------------------------------------------------
-- Offline mesh
-- -----------------------------------------------------------------------------
CREATE TABLE mesh_devices (
  device_id       VARCHAR(64) PRIMARY KEY,
  public_key_jwk  JSONB NOT NULL,
  person_id       UUID REFERENCES persons(id) ON DELETE SET NULL,
  registered_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE mesh_messages (
  message_uuid    UUID PRIMARY KEY,
  type            VARCHAR(10) NOT NULL CHECK (type IN ('SOS', 'STATUS', 'CHAT', 'ACK')),
  payload         JSONB NOT NULL,
  ttl             INTEGER NOT NULL,
  hop_count       INTEGER NOT NULL,
  origin_device   VARCHAR(64) NOT NULL,
  gateway_device  VARCHAR(64),
  signature       TEXT NOT NULL,
  sos_id          UUID REFERENCES sos_reports(id) ON DELETE SET NULL,
  received_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- -----------------------------------------------------------------------------
-- Staff (coordinators, rescue teams, shelter staff)
-- -----------------------------------------------------------------------------
CREATE TABLE staff_users (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  username       VARCHAR(50) UNIQUE NOT NULL,
  password_hash  VARCHAR(255) NOT NULL,
  full_name      VARCHAR(150) NOT NULL,
  role           staff_role NOT NULL,
  team_id        UUID REFERENCES rescue_teams(id) ON DELETE SET NULL,
  shelter_id     UUID REFERENCES shelters(id) ON DELETE SET NULL,
  active         BOOLEAN NOT NULL DEFAULT TRUE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- -----------------------------------------------------------------------------
-- Audit and planning
-- -----------------------------------------------------------------------------
CREATE TABLE family_lookups (
  id                 BIGSERIAL PRIMARY KEY,
  requester_user_id  UUID REFERENCES users(id) ON DELETE SET NULL,
  requester_phone    VARCHAR(20),
  person_id          UUID,
  allowed            BOOLEAN NOT NULL,
  reason             TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_family_lookups_created ON family_lookups (created_at DESC);

CREATE TABLE resource_plans (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  incident_id         UUID REFERENCES incidents(id) ON DELETE CASCADE,
  plan                JSONB NOT NULL,
  explanation         TEXT,
  explanation_source  VARCHAR(10),
  status              VARCHAR(10) NOT NULL DEFAULT 'PROPOSED'
                      CHECK (status IN ('PROPOSED', 'APPROVED', 'REJECTED')),
  created_by          VARCHAR(150),
  approved_by         VARCHAR(150),
  approved_at         TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
