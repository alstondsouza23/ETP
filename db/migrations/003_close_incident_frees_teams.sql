-- =============================================================================
-- 003: closing an incident also ends its open rescue assignments and frees
-- the teams, so the next incident starts with every team AVAILABLE.
-- =============================================================================
CREATE OR REPLACE FUNCTION close_incident(p_incident_id UUID, p_actor TEXT) RETURNS INTEGER
LANGUAGE plpgsql AS $$
DECLARE
  v_count INTEGER := 0;
  r       RECORD;
BEGIN
  PERFORM 1 FROM incidents WHERE id = p_incident_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'incident % not found', p_incident_id USING ERRCODE = 'AB404';
  END IF;

  UPDATE incidents SET status = 'CLOSED', closed_at = NOW() WHERE id = p_incident_id;

  UPDATE shelter_checkins SET checked_out_at = NOW(), note = COALESCE(note || ' | ', '') || 'Incident closed'
  WHERE incident_id = p_incident_id AND checked_out_at IS NULL;

  UPDATE rescue_teams t SET status = 'AVAILABLE'
    FROM assignments a JOIN sos_reports s ON s.id = a.sos_id
   WHERE a.team_id = t.id AND s.incident_id = p_incident_id
     AND a.status IN ('ASSIGNED', 'EN_ROUTE', 'ON_SITE') AND t.status = 'BUSY';

  UPDATE assignments a SET status = 'FAILED', completed_at = NOW(), updated_at = NOW(),
         note = COALESCE(a.note || ' | ', '') || 'Incident closed'
    FROM sos_reports s
   WHERE s.id = a.sos_id AND s.incident_id = p_incident_id
     AND a.status IN ('ASSIGNED', 'EN_ROUTE', 'ON_SITE');

  UPDATE sos_reports SET status = 'RESOLVED', updated_at = NOW()
  WHERE incident_id = p_incident_id AND status IN ('OPEN', 'ASSIGNED');

  -- Reset people who are not part of another active incident.
  FOR r IN
    SELECT DISTINCT ip.person_id AS id
    FROM v_incident_persons ip
    JOIN persons p ON p.id = ip.person_id
    WHERE ip.incident_id = p_incident_id
      AND p.state <> 'REGISTERED'
      AND person_active_incident(p.id) IS NULL
  LOOP
    PERFORM transition_person(r.id, 'REGISTERED', 'SYSTEM', p_actor, p_incident_id,
                              NULL, NULL, 'Incident closed', '{}'::jsonb, FALSE);
    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;
