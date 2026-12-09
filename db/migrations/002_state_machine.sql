-- =============================================================================
-- 002_state_machine.sql — allowed transitions, transition_person(), guards,
-- append-only event log, realtime NOTIFY, zone assignment, incident lifecycle,
-- silence escalation and the headcount view.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Allowed state moves
-- -----------------------------------------------------------------------------
INSERT INTO state_transitions (from_state, to_state) VALUES
  -- Incident activation, emergencies outside an incident, pre-emptive evacuation
  ('REGISTERED', 'AT_RISK'),
  ('REGISTERED', 'SOS'),
  ('REGISTERED', 'IN_SHELTER'),

  ('AT_RISK', 'CHECKED_IN_SAFE'),
  ('AT_RISK', 'UNKNOWN'),
  ('AT_RISK', 'SOS'),
  ('AT_RISK', 'LOCATED'),
  ('AT_RISK', 'RESCUE_ASSIGNED'),
  ('AT_RISK', 'RESCUED'),
  ('AT_RISK', 'IN_SHELTER'),
  ('AT_RISK', 'CONFIRMED_SAFE'),

  -- Contact re-established moves UNKNOWN back to AT_RISK.
  ('UNKNOWN', 'AT_RISK'),
  ('UNKNOWN', 'CHECKED_IN_SAFE'),
  ('UNKNOWN', 'SOS'),
  ('UNKNOWN', 'LOCATED'),
  ('UNKNOWN', 'RESCUE_ASSIGNED'),
  ('UNKNOWN', 'RESCUED'),
  ('UNKNOWN', 'IN_SHELTER'),
  ('UNKNOWN', 'CONFIRMED_SAFE'),

  ('CHECKED_IN_SAFE', 'SOS'),
  ('CHECKED_IN_SAFE', 'RESCUED'),
  ('CHECKED_IN_SAFE', 'IN_SHELTER'),
  ('CHECKED_IN_SAFE', 'CONFIRMED_SAFE'),

  -- A cancelled (false-alarm) SOS returns people to AT_RISK.
  ('SOS', 'AT_RISK'),
  ('LOCATED', 'AT_RISK'),
  ('SOS', 'CHECKED_IN_SAFE'),
  ('SOS', 'LOCATED'),
  ('SOS', 'RESCUE_ASSIGNED'),
  ('SOS', 'RESCUED'),
  ('SOS', 'IN_SHELTER'),
  ('SOS', 'CONFIRMED_SAFE'),

  ('LOCATED', 'SOS'),
  ('LOCATED', 'RESCUE_ASSIGNED'),
  ('LOCATED', 'RESCUED'),
  ('LOCATED', 'IN_SHELTER'),
  ('LOCATED', 'CONFIRMED_SAFE'),

  -- A failed rescue returns people to SOS.
  ('RESCUE_ASSIGNED', 'SOS'),
  ('RESCUE_ASSIGNED', 'RESCUED'),
  ('RESCUE_ASSIGNED', 'IN_SHELTER'),
  ('RESCUE_ASSIGNED', 'CONFIRMED_SAFE'),

  -- RESCUED is still unaccounted until a shelter or volunteer registers them.
  ('RESCUED', 'IN_SHELTER'),
  ('RESCUED', 'CONFIRMED_SAFE'),

  ('IN_SHELTER', 'CONFIRMED_SAFE'),
  ('IN_SHELTER', 'SOS'),

  ('CONFIRMED_SAFE', 'SOS'),
  ('CONFIRMED_SAFE', 'IN_SHELTER'),

  -- Incident closure resets everyone to REGISTERED.
  ('AT_RISK', 'REGISTERED'),
  ('UNKNOWN', 'REGISTERED'),
  ('CHECKED_IN_SAFE', 'REGISTERED'),
  ('SOS', 'REGISTERED'),
  ('LOCATED', 'REGISTERED'),
  ('RESCUE_ASSIGNED', 'REGISTERED'),
  ('RESCUED', 'REGISTERED'),
  ('IN_SHELTER', 'REGISTERED'),
  ('CONFIRMED_SAFE', 'REGISTERED');

-- Unaccounted = in an affected zone and not self-reported safe, verified safe
-- or in a shelter.
CREATE FUNCTION is_unaccounted(p_state person_state) RETURNS BOOLEAN
LANGUAGE sql IMMUTABLE AS $$
  SELECT p_state IN ('AT_RISK', 'UNKNOWN', 'SOS', 'LOCATED', 'RESCUE_ASSIGNED', 'RESCUED');
$$;

CREATE FUNCTION can_transition(p_from person_state, p_to person_state) RETURNS BOOLEAN
LANGUAGE sql STABLE AS $$
  SELECT p_from = p_to
      OR EXISTS (SELECT 1 FROM state_transitions WHERE from_state = p_from AND to_state = p_to);
$$;

-- Missing-person priority: base score by state + 10 per vulnerability flag
-- (capped at three flags).
CREATE FUNCTION missing_priority(p_state person_state, p_vulnerabilities TEXT[]) RETURNS INTEGER
LANGUAGE sql IMMUTABLE AS $$
  SELECT (CASE p_state
            WHEN 'SOS' THEN 50
            WHEN 'UNKNOWN' THEN 40
            WHEN 'LOCATED' THEN 30
            WHEN 'RESCUE_ASSIGNED' THEN 20
            WHEN 'RESCUED' THEN 15
            WHEN 'AT_RISK' THEN 10
            ELSE 0
          END)
       + 10 * LEAST(COALESCE(cardinality(p_vulnerabilities), 0), 3);
$$;

-- -----------------------------------------------------------------------------
-- Guard: persons.state can only change through transition_person().
-- -----------------------------------------------------------------------------
CREATE FUNCTION guard_person_state() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'REGISTERED' AND COALESCE(current_setting('abhedya.transition', true), 'off') <> 'on' THEN
      RAISE EXCEPTION 'new persons must start in REGISTERED (got %)', NEW.state
        USING ERRCODE = 'AB409';
    END IF;
  ELSIF NEW.state IS DISTINCT FROM OLD.state
        AND COALESCE(current_setting('abhedya.transition', true), 'off') <> 'on' THEN
    RAISE EXCEPTION 'person state can only be changed through transition_person() (% -> %)', OLD.state, NEW.state
      USING ERRCODE = 'AB409';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_persons_state_guard
  BEFORE INSERT OR UPDATE OF state ON persons
  FOR EACH ROW EXECUTE FUNCTION guard_person_state();

-- -----------------------------------------------------------------------------
-- transition_person(): the single way to change a person's state.
--   * same state  -> silent no-op (safe for offline / mesh retries)
--   * illegal move -> SQLSTATE AB409 (HTTP 409)
--   * only LIVE positions overwrite last known location
-- -----------------------------------------------------------------------------
CREATE FUNCTION transition_person(
  p_person_id   UUID,
  p_to          person_state,
  p_source      TEXT,
  p_actor       TEXT DEFAULT NULL,
  p_incident_id UUID DEFAULT NULL,
  p_location    geometry DEFAULT NULL,
  p_confidence  location_confidence DEFAULT NULL,
  p_note        TEXT DEFAULT NULL,
  p_metadata    JSONB DEFAULT '{}'::jsonb,
  p_contact     BOOLEAN DEFAULT FALSE
) RETURNS JSONB
LANGUAGE plpgsql AS $$
DECLARE
  v_from     person_state;
  v_event_id BIGINT;
  v_live     BOOLEAN := (p_confidence = 'LIVE' AND p_location IS NOT NULL);
BEGIN
  SELECT state INTO v_from FROM persons WHERE id = p_person_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'person % not found', p_person_id USING ERRCODE = 'AB404';
  END IF;

  IF v_from = p_to THEN
    IF p_contact OR v_live THEN
      UPDATE persons SET
        last_contact_at     = CASE WHEN p_contact THEN NOW() ELSE last_contact_at END,
        last_location       = CASE WHEN v_live THEN p_location ELSE last_location END,
        last_location_at    = CASE WHEN v_live THEN NOW() ELSE last_location_at END,
        location_confidence = CASE WHEN v_live THEN 'LIVE'::location_confidence ELSE location_confidence END,
        updated_at          = NOW()
      WHERE id = p_person_id;
    END IF;
    RETURN jsonb_build_object('changed', false, 'from', v_from, 'to', p_to);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM state_transitions WHERE from_state = v_from AND to_state = p_to) THEN
    RAISE EXCEPTION 'illegal state transition % -> % for person %', v_from, p_to, p_person_id
      USING ERRCODE = 'AB409';
  END IF;

  PERFORM set_config('abhedya.transition', 'on', true);
  UPDATE persons SET
    state               = p_to,
    last_contact_at     = CASE WHEN p_contact THEN NOW() ELSE last_contact_at END,
    last_location       = CASE WHEN v_live THEN p_location ELSE last_location END,
    last_location_at    = CASE WHEN v_live THEN NOW() ELSE last_location_at END,
    location_confidence = CASE WHEN v_live THEN 'LIVE'::location_confidence ELSE location_confidence END,
    updated_at          = NOW()
  WHERE id = p_person_id;
  PERFORM set_config('abhedya.transition', 'off', true);

  INSERT INTO person_events (person_id, incident_id, from_state, to_state, source, actor,
                             location, confidence, note, metadata)
  VALUES (p_person_id, p_incident_id, v_from, p_to, p_source, p_actor,
          p_location, p_confidence, p_note, COALESCE(p_metadata, '{}'::jsonb))
  RETURNING id INTO v_event_id;

  RETURN jsonb_build_object('changed', true, 'from', v_from, 'to', p_to, 'event_id', v_event_id);
END;
$$;

-- -----------------------------------------------------------------------------
-- Append-only event log
-- -----------------------------------------------------------------------------
CREATE FUNCTION forbid_event_mutation() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'person_events is append-only (% rejected)', TG_OP USING ERRCODE = 'AB403';
END;
$$;

CREATE TRIGGER trg_person_events_append_only
  BEFORE UPDATE OR DELETE ON person_events
  FOR EACH ROW EXECUTE FUNCTION forbid_event_mutation();

CREATE TRIGGER trg_person_events_no_truncate
  BEFORE TRUNCATE ON person_events
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_event_mutation();

-- -----------------------------------------------------------------------------
-- Realtime: every person_events insert NOTIFYs the API, whichever writer made it.
-- -----------------------------------------------------------------------------
CREATE FUNCTION notify_person_event() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('person_event', json_build_object(
    'id', NEW.id,
    'person_id', NEW.person_id,
    'incident_id', NEW.incident_id,
    'from_state', NEW.from_state,
    'to_state', NEW.to_state,
    'source', NEW.source,
    'actor', NEW.actor,
    'note', NEW.note,
    'created_at', NEW.created_at
  )::text);
  RETURN NULL;
END;
$$;

CREATE TRIGGER trg_person_events_notify
  AFTER INSERT ON person_events
  FOR EACH ROW EXECUTE FUNCTION notify_person_event();

-- Generic change notification for dashboards (table, op, id).
CREATE FUNCTION notify_entity_change() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
DECLARE
  v_row JSONB;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_row := to_jsonb(OLD);
  ELSE
    v_row := to_jsonb(NEW);
  END IF;
  PERFORM pg_notify('entity_change', json_build_object(
    'table', TG_TABLE_NAME,
    'op', TG_OP,
    'id', v_row ->> TG_ARGV[0]
  )::text);
  RETURN NULL;
END;
$$;

CREATE TRIGGER trg_sos_notify AFTER INSERT OR UPDATE ON sos_reports
  FOR EACH ROW EXECUTE FUNCTION notify_entity_change('id');
CREATE TRIGGER trg_assignments_notify AFTER INSERT OR UPDATE ON assignments
  FOR EACH ROW EXECUTE FUNCTION notify_entity_change('id');
CREATE TRIGGER trg_teams_notify AFTER INSERT OR UPDATE ON rescue_teams
  FOR EACH ROW EXECUTE FUNCTION notify_entity_change('id');
CREATE TRIGGER trg_shelters_notify AFTER INSERT OR UPDATE ON shelters
  FOR EACH ROW EXECUTE FUNCTION notify_entity_change('id');
CREATE TRIGGER trg_checkins_notify AFTER INSERT OR UPDATE ON shelter_checkins
  FOR EACH ROW EXECUTE FUNCTION notify_entity_change('id');
CREATE TRIGGER trg_alerts_notify AFTER INSERT OR UPDATE ON alerts
  FOR EACH ROW EXECUTE FUNCTION notify_entity_change('id');
CREATE TRIGGER trg_risk_notify AFTER INSERT ON risk_scores
  FOR EACH ROW EXECUTE FUNCTION notify_entity_change('id');
CREATE TRIGGER trg_incidents_notify AFTER INSERT OR UPDATE ON incidents
  FOR EACH ROW EXECUTE FUNCTION notify_entity_change('id');
CREATE TRIGGER trg_zones_notify AFTER INSERT OR UPDATE OR DELETE ON zones
  FOR EACH ROW EXECUTE FUNCTION notify_entity_change('id');
CREATE TRIGGER trg_plans_notify AFTER INSERT OR UPDATE ON resource_plans
  FOR EACH ROW EXECUTE FUNCTION notify_entity_change('id');
CREATE TRIGGER trg_mesh_notify AFTER INSERT ON mesh_messages
  FOR EACH ROW EXECUTE FUNCTION notify_entity_change('message_uuid');
CREATE TRIGGER trg_persons_location_notify AFTER UPDATE OF last_location ON persons
  FOR EACH ROW WHEN (NEW.last_location IS DISTINCT FROM OLD.last_location)
  EXECUTE FUNCTION notify_entity_change('id');

-- -----------------------------------------------------------------------------
-- Zone assignment by point-in-polygon (households <-> zones)
-- -----------------------------------------------------------------------------
CREATE FUNCTION assign_household_zones() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM household_zones WHERE household_id = NEW.id;
  IF NEW.geom IS NOT NULL THEN
    INSERT INTO household_zones (household_id, zone_id)
    SELECT NEW.id, z.id FROM zones z WHERE ST_Covers(z.geom, NEW.geom);
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER trg_households_assign_zones
  AFTER INSERT OR UPDATE OF geom ON households
  FOR EACH ROW EXECUTE FUNCTION assign_household_zones();

CREATE FUNCTION assign_zone_households() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM household_zones WHERE zone_id = NEW.id;
  INSERT INTO household_zones (household_id, zone_id)
  SELECT h.id, NEW.id FROM households h
  WHERE h.geom IS NOT NULL AND ST_Covers(NEW.geom, h.geom);
  RETURN NULL;
END;
$$;

CREATE TRIGGER trg_zones_assign_households
  AFTER INSERT OR UPDATE OF geom ON zones
  FOR EACH ROW EXECUTE FUNCTION assign_zone_households();

-- -----------------------------------------------------------------------------
-- Who belongs to an incident: everyone living in its zones, plus anyone covered
-- by an SOS filed against it (e.g. a visitor outside the mapped zones).
-- -----------------------------------------------------------------------------
CREATE VIEW v_incident_persons AS
  SELECT iz.incident_id, p.id AS person_id
  FROM incident_zones iz
  JOIN household_zones hz ON hz.zone_id = iz.zone_id
  JOIN persons p ON p.household_id = hz.household_id
  UNION
  SELECT s.incident_id, unnest(s.covered_person_ids) AS person_id
  FROM sos_reports s
  WHERE s.incident_id IS NOT NULL;

CREATE VIEW v_incident_headcount AS
  SELECT
    ip.incident_id,
    COUNT(*)::int                                                           AS total,
    COUNT(*) FILTER (WHERE p.onboarded)::int                                AS onboarded,
    COUNT(*) FILTER (WHERE NOT p.onboarded)::int                            AS not_onboarded,
    COUNT(*) FILTER (WHERE p.state = 'REGISTERED')::int                     AS registered,
    COUNT(*) FILTER (WHERE p.state = 'AT_RISK')::int                        AS at_risk,
    COUNT(*) FILTER (WHERE p.state = 'CHECKED_IN_SAFE')::int                AS checked_in_safe,
    COUNT(*) FILTER (WHERE p.state = 'UNKNOWN')::int                        AS unknown,
    COUNT(*) FILTER (WHERE p.state = 'SOS')::int                            AS sos,
    COUNT(*) FILTER (WHERE p.state = 'LOCATED')::int                        AS located,
    COUNT(*) FILTER (WHERE p.state = 'RESCUE_ASSIGNED')::int                AS rescue_assigned,
    COUNT(*) FILTER (WHERE p.state = 'RESCUED')::int                        AS rescued,
    COUNT(*) FILTER (WHERE p.state = 'IN_SHELTER')::int                     AS in_shelter,
    COUNT(*) FILTER (WHERE p.state = 'CONFIRMED_SAFE')::int                 AS confirmed_safe,
    COUNT(*) FILTER (WHERE is_unaccounted(p.state))::int                    AS unaccounted,
    COUNT(*) FILTER (WHERE is_unaccounted(p.state)
                       AND cardinality(p.vulnerabilities) > 0)::int         AS unaccounted_vulnerable
  FROM v_incident_persons ip
  JOIN persons p ON p.id = ip.person_id
  GROUP BY ip.incident_id;

-- The active incident (if any) a person currently belongs to.
CREATE FUNCTION person_active_incident(p_person_id UUID) RETURNS UUID
LANGUAGE sql STABLE AS $$
  SELECT i.id
  FROM incidents i
  JOIN incident_zones iz ON iz.incident_id = i.id
  JOIN household_zones hz ON hz.zone_id = iz.zone_id
  JOIN persons p ON p.household_id = hz.household_id
  WHERE p.id = p_person_id AND i.status = 'ACTIVE'
  ORDER BY i.activated_at DESC
  LIMIT 1;
$$;

-- -----------------------------------------------------------------------------
-- Incident lifecycle
-- -----------------------------------------------------------------------------
CREATE FUNCTION activate_incident(p_incident_id UUID, p_actor TEXT) RETURNS INTEGER
LANGUAGE plpgsql AS $$
DECLARE
  v_status TEXT;
  v_count  INTEGER := 0;
  r        RECORD;
BEGIN
  SELECT status INTO v_status FROM incidents WHERE id = p_incident_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'incident % not found', p_incident_id USING ERRCODE = 'AB404';
  END IF;
  IF v_status = 'CLOSED' THEN
    RAISE EXCEPTION 'incident % is closed', p_incident_id USING ERRCODE = 'AB409';
  END IF;

  UPDATE incidents SET status = 'ACTIVE', activated_at = COALESCE(activated_at, NOW())
  WHERE id = p_incident_id;

  FOR r IN
    SELECT DISTINCT p.id
    FROM incident_zones iz
    JOIN household_zones hz ON hz.zone_id = iz.zone_id
    JOIN persons p ON p.household_id = hz.household_id
    WHERE iz.incident_id = p_incident_id AND p.state = 'REGISTERED'
  LOOP
    PERFORM transition_person(r.id, 'AT_RISK', 'SYSTEM', p_actor, p_incident_id,
                              NULL, NULL, 'Incident activated', '{}'::jsonb, FALSE);
    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

CREATE FUNCTION close_incident(p_incident_id UUID, p_actor TEXT) RETURNS INTEGER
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

-- -----------------------------------------------------------------------------
-- Silence escalation: AT_RISK with no contact for the window -> UNKNOWN.
-- -----------------------------------------------------------------------------
CREATE FUNCTION mark_silent(p_incident_id UUID) RETURNS INTEGER
LANGUAGE plpgsql AS $$
DECLARE
  v_count INTEGER := 0;
  r       RECORD;
BEGIN
  FOR r IN
    SELECT DISTINCT p.id, i.silence_minutes
    FROM incidents i
    JOIN v_incident_persons ip ON ip.incident_id = i.id
    JOIN persons p ON p.id = ip.person_id
    WHERE i.id = p_incident_id
      AND i.status = 'ACTIVE'
      AND p.state = 'AT_RISK'
      AND GREATEST(COALESCE(p.last_contact_at, i.activated_at), i.activated_at)
          < NOW() - make_interval(mins => i.silence_minutes)
  LOOP
    PERFORM transition_person(r.id, 'UNKNOWN', 'JOB', 'silence-escalation', p_incident_id,
                              NULL, NULL,
                              format('No contact for %s minutes', r.silence_minutes),
                              '{}'::jsonb, FALSE);
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END;
$$;

-- -----------------------------------------------------------------------------
-- Euclidean distance between two face embeddings (plain arrays).
-- -----------------------------------------------------------------------------
CREATE FUNCTION embedding_distance(a REAL[], b REAL[]) RETURNS DOUBLE PRECISION
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT sqrt(sum((x - y) * (x - y)))
  FROM unnest(a, b) AS t(x, y);
$$;
