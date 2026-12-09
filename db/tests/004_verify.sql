-- Run after migration 004 in a disposable development database.
BEGIN;
DO $$
BEGIN
  BEGIN
    INSERT INTO otp_verifications (phone_number, otp_hash, expires_at, attempts)
    VALUES ('TEST-ONLY', 'test-only', NOW() + interval '5 minutes', -1);
    RAISE EXCEPTION 'Expected negative attempts to be rejected';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM NOT LIKE '%chk_otp_attempts_nonnegative%' THEN RAISE; END IF;
  END;
  BEGIN
    INSERT INTO rescue_teams (name, members_count) VALUES ('test-only-' || gen_random_uuid(), -1);
    RAISE EXCEPTION 'Expected negative team size to be rejected';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM NOT LIKE '%chk_rescue_members_nonnegative%' THEN RAISE; END IF;
  END;
  BEGIN
    INSERT INTO sos_reports (client_uuid, report_count) VALUES (gen_random_uuid(), 0);
    RAISE EXCEPTION 'Expected zero report count to be rejected';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM NOT LIKE '%chk_sos_report_count_positive%' THEN RAISE; END IF;
  END;
END $$;
SELECT indexname FROM pg_indexes WHERE schemaname = current_schema()
AND indexname IN ('idx_assignments_team_history','idx_assignments_sos_history',
'idx_checkins_person_history','idx_checkins_incident','idx_shelters_geom');
ROLLBACK;
