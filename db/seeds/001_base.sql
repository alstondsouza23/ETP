-- =============================================================================
-- 001_base.sql — reference data for development and the hackathon demo.
-- Idempotent: safe to run more than once.
--
-- The Person Registry itself is NOT seeded here. Import it from the panchayat
-- CSV (db/seeds/demo_panchayat.csv) through the admin dashboard or
-- `npm run demo:import` in server/.
-- =============================================================================

-- Hazard zones (south Bengaluru demo region + one landslide zone) -------------
INSERT INTO zones (id, name, hazard_type, description, river_danger_level_m, slope_deg, geom) VALUES
  ('10000000-0000-0000-0000-000000000001', 'Koramangala Valley Flood Zone', 'FLOOD',
   'Low-lying blocks along the Koramangala-Challaghatta storm-water drain.', 3.00, 2.0,
   ST_Multi(ST_GeomFromText('POLYGON((77.615 12.928, 77.633 12.928, 77.633 12.942, 77.615 12.942, 77.615 12.928))', 4326))),
  ('10000000-0000-0000-0000-000000000002', 'Ejipura Low-lying Flood Zone', 'FLOOD',
   'Ejipura and Viveknagar pockets that flood when the valley drain backs up.', 2.50, 1.5,
   ST_Multi(ST_GeomFromText('POLYGON((77.626 12.942, 77.642 12.942, 77.642 12.952, 77.626 12.952, 77.626 12.942))', 4326))),
  ('10000000-0000-0000-0000-000000000003', 'Bellandur Lake Catchment', 'FLOOD',
   'Residential layouts downstream of Bellandur lake.', 4.00, 1.0,
   ST_Multi(ST_GeomFromText('POLYGON((77.660 12.920, 77.690 12.920, 77.690 12.940, 77.660 12.940, 77.660 12.920))', 4326))),
  ('10000000-0000-0000-0000-000000000004', 'Nandi Hills Slope Zone', 'LANDSLIDE',
   'Steep laterite slopes on the Nandi Hills approach road.', NULL, 32.0,
   ST_Multi(ST_GeomFromText('POLYGON((77.670 13.360, 77.690 13.360, 77.690 13.380, 77.670 13.380, 77.670 13.360))', 4326)))
ON CONFLICT (id) DO NOTHING;

-- Shelters (on higher ground, outside the flood zones) -------------------------
INSERT INTO shelters (id, name, address, capacity, has_medic, has_cold_storage, road_access, facilities, contact_phone, geom) VALUES
  ('20000000-0000-0000-0000-000000000001', 'Shelter A - Govt. High School Koramangala',
   'Govt. High School, 1st Block, Koramangala', 50, FALSE, FALSE, TRUE,
   ARRAY['drinking_water', 'toilets', 'kitchen'], '+918022000001',
   ST_SetSRID(ST_MakePoint(77.6120, 12.9340), 4326)),
  ('20000000-0000-0000-0000-000000000002', 'Shelter B - St. John''s Community Hall',
   'St. John''s Community Hall, Sarjapur Road', 20, TRUE, TRUE, TRUE,
   ARRAY['drinking_water', 'toilets', 'medical_bay', 'cold_storage'], '+918022000002',
   ST_SetSRID(ST_MakePoint(77.6200, 12.9250), 4326)),
  ('20000000-0000-0000-0000-000000000003', 'Shelter C - BBMP Ward Office Hall HSR',
   'BBMP Ward Office, Sector 2, HSR Layout', 30, FALSE, FALSE, FALSE,
   ARRAY['drinking_water', 'toilets'], '+918022000003',
   ST_SetSRID(ST_MakePoint(77.6400, 12.9150), 4326))
ON CONFLICT (id) DO NOTHING;

-- Rescue teams -------------------------------------------------------------------
INSERT INTO rescue_teams (id, name, team_type, members_count, phone, capabilities, base_location) VALUES
  ('30000000-0000-0000-0000-000000000001', 'NDRF Team Alpha', 'NDRF', 8, '+919000000001',
   ARRAY['boat', 'swift_water', 'first_aid'], ST_SetSRID(ST_MakePoint(77.6100, 12.9400), 4326)),
  ('30000000-0000-0000-0000-000000000002', 'Fire & Emergency Bravo', 'FIRE', 6, '+919000000002',
   ARRAY['ladder', 'first_aid', 'pump'], ST_SetSRID(ST_MakePoint(77.6220, 12.9550), 4326)),
  ('30000000-0000-0000-0000-000000000003', 'Civil Defence Charlie', 'CIVIL_DEFENCE', 5, '+919000000003',
   ARRAY['first_aid', 'evacuation'], ST_SetSRID(ST_MakePoint(77.6450, 12.9300), 4326)),
  ('30000000-0000-0000-0000-000000000004', 'SDRF Team Delta', 'SDRF', 8, '+919000000004',
   ARRAY['boat', 'medical', 'stretcher'], ST_SetSRID(ST_MakePoint(77.6000, 12.9200), 4326))
ON CONFLICT (id) DO NOTHING;

-- Staff accounts (development only — change before any real use) ----------------
INSERT INTO staff_users (username, password_hash, full_name, role, team_id, shelter_id) VALUES
  ('admin',   crypt('admin123',   gen_salt('bf', 10)), 'Meera Rao (District Coordinator)', 'ADMIN',   NULL, NULL),
  ('rescue',  crypt('rescue123',  gen_salt('bf', 10)), 'Inspector Vikram Singh (NDRF Alpha)', 'RESCUE',
   '30000000-0000-0000-0000-000000000001', NULL),
  ('shelter', crypt('shelter123', gen_salt('bf', 10)), 'Asha Thomas (Shelter B Warden)', 'SHELTER',
   NULL, '20000000-0000-0000-0000-000000000002')
ON CONFLICT (username) DO NOTHING;

-- Demo incident (DRAFT until a coordinator activates it) -------------------------
INSERT INTO incidents (id, name, hazard_type, description, status, silence_minutes, created_by) VALUES
  ('40000000-0000-0000-0000-000000000001', 'Koramangala Urban Flood', 'FLOOD',
   'Flash flooding along the Koramangala valley drain after extreme rainfall.', 'DRAFT', 15, 'seed')
ON CONFLICT (id) DO NOTHING;

INSERT INTO incident_zones (incident_id, zone_id) VALUES
  ('40000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001'),
  ('40000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000002')
ON CONFLICT DO NOTHING;
