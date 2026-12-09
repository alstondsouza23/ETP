-- Add integrity checks and indexes without changing existing API columns.
-- NOT VALID preserves legacy rows while enforcing checks on new writes.
ALTER TABLE otp_verifications ADD CONSTRAINT chk_otp_attempts_nonnegative
  CHECK (attempts >= 0) NOT VALID;
ALTER TABLE sos_reports ADD CONSTRAINT chk_sos_report_count_positive
  CHECK (report_count >= 1) NOT VALID;
ALTER TABLE rescue_teams ADD CONSTRAINT chk_rescue_members_nonnegative
  CHECK (members_count >= 0) NOT VALID;

-- Full indexes also cover historical assignments/check-ins, unlike the
-- existing partial indexes for active records.
CREATE INDEX idx_assignments_team_history ON assignments (team_id, created_at DESC);
CREATE INDEX idx_assignments_sos_history ON assignments (sos_id, created_at DESC);
CREATE INDEX idx_checkins_person_history ON shelter_checkins (person_id, checked_in_at DESC);
CREATE INDEX idx_checkins_incident ON shelter_checkins (incident_id);
CREATE INDEX idx_shelters_geom ON shelters USING GIST (geom);
