# Abhedya: build status and what's left

Snapshot taken mid-session (16 Nov 2026) when work had to stop. The spec is `innovoexx.pdf` (Project Abhedya, PS5).

## How to run

```bash
docker compose up -d                       # PostgreSQL 16 + PostGIS (the only Docker piece)
cd server && npm install && npm run dev    # API on :4000, creates DB "resqtech" and migrates/seeds automatically
cd risk && python -m venv .venv && .venv/Scripts/pip install -r requirements.txt
.venv/Scripts/python -m uvicorn app.main:app --port 8000   # risk + optimizer (models train on first start)
cd admin-web && npm install && npm run dev # coordinator console (Vite). Port 5173 may be taken; use --port 5174
cd mobile && npm install && npm start      # citizen app (Expo)
cd server && npm run demo                  # live 24-person flood demo against the running API (--fast / --step)
```

Staff logins: `admin/admin123`, `rescue/rescue123`, `shelter/shelter123`. Citizen demo phones: 9876543210 (Arjun), 9845000001 (Ramesh), 9845000021 (Suresh). OTP is returned as `devMockOTP` with `SMS_PROVIDER=development`.

LLM triage: put `LLM_API_KEY=...` in the root `.env` (Groq `gsk_…` or xAI `xai-…`; auto-detected). Without it, rule-based fallbacks are used everywhere.

The root `.env` now points at database `resqtech`. The old `abhedya` database (empty, old schema) and a `resqtech_scratch` database still exist in the container and can be dropped.

## Done and verified

**Database** (`db/migrations`, `db/seeds`): full PDF schema; state machine in `state_transitions`; `transition_person()` is the only way to change state (a trigger blocks direct updates); same-state calls are no-ops; illegal moves raise SQLSTATE AB409 (HTTP 409); append-only `person_events`; NOTIFY triggers; automatic household-to-zone matching (PostGIS point-in-polygon); `v_incident_headcount`; `mark_silent()`; `activate_incident()` / `close_incident()`; missing-person priority score. Seeds: 4 zones, 3 shelters, 4 teams, staff, a draft incident, and the 24-person/8-household demo CSV.

**API** (`server/`): every PDF route plus staff JWT auth with roles (replaces the dev headers); authenticated Socket.IO rooms (`person_event`, `my_status`, `family_status`, `alert`, `entity_change`); OTP profile claim; CSV import (stores only the last 4 ID digits); SOS ingest that is idempotent, merges duplicates (shared person, or within 50 m and 20 min) and falls back on location (LIVE, then STALE, then ADDRESS); rescue assign/progress; shelter check-in with capacity; family lookup with audit log; alert workflow (Red needs approval); risk scheduler; LLM triage (classification, semantic duplicates, situation summary, plan explanation); signed mesh upload; SMS gateway; face enrol/match plus missing-person reports; resource plans; jobs (silence check every minute, biometric purge, risk every 15 min).
Tests: `cd server && npm test` gives **42/42 passing**, reproducing every row of the PDF verification table plus realtime delivery.

**Risk service** (`risk/`): per-hazard XGBoost (trained on synthetic data; documented) plus hard thresholds; live Open-Meteo weather; plain-language reason and top drivers; OR-Tools CP-SAT shelter optimizer with a resource estimate. `pytest` gives **14/14 passing**. `npm run demo` ran end to end with the real service.

**Admin console** (`admin-web/`): typechecks and builds. Pages: Dashboard, Live map (Leaflet), Unaccounted, Rescue, Shelters (face/QR/manual check-in, face enrolment), Missing persons, Resource plan, Alerts, Zones & risk (scenario simulator, polygon drawing), Incidents, Registry, Mesh simulator, System & audit.
Browser-tested so far: login, dashboard, map, unaccounted, rescue, shelters, alerts, zones & risk, and the mesh simulator (6 phones registered, signed SOS hopped 5 phones).

## Not finished / still to do

**Latest mobile status (most recent session):**
- **Data layer is done:** `services/citizenContext.tsx` (status, alerts, sockets, offline queue, location heartbeat), `citizenApi.ts`, `offlineQueue.ts`, `socket.ts`, `location.ts`, `types/citizen.ts`, `constants/Status.ts`, and the components `EvacuationAlertOverlay`, `ShelterCard`, `LocationSharingToggle`, `ui/Banner`, `ui/StateView`. The tabs layout already uses `useCitizen()`.
- **Screens still show mock data and need wiring to `useCitizen()`:** `app/(tabs)/index.tsx` (Home), `app/sos/index.tsx` (use `submitSos` with `newClientUuid()`), `alerts.tsx`, `family.tsx` (`citizenApi.getLinkedFamily` / `getFamilyLinks`), `safety.tsx` (`getPublicShelters` + `ShelterCard`), `profile.tsx` (QR `abhedya:person:<personId>` with react-native-qrcode-svg, plus `LocationSharingToggle`).
- **Household setup:** `app/auth/household-setup.tsx` still passes `totalMembers`, the one known `tsc` error. Remove it, send `location` (from `getCurrentLocation()`) and per-member `vulnerabilities`, and navigate with `router.replace('/(tabs)')` instead of inside `Alert.alert`, which does nothing on web.
- **Then:** run `npx tsc --noEmit` and `npx expo export --platform web`, and test with `npx expo start --web`.

1. **Finish browser testing of the admin console.** Interrupted at the step where the mesh gateway (Phone 6) goes online and uploads. Still to check in the browser: gateway upload, then the SOS appears in the Rescue queue; assign a team; shelter manual/QR/face check-in; Generate plan; Missing persons; Incidents create/activate/close; Registry CSV import; rescue and shelter role logins. The mesh layout was just re-tuned (chain start, RANGE 20); re-check it looks right.
2. **Mobile citizen app** (`mobile/`): a background agent was wiring it to the real backend when work stopped. The files under `mobile/` in this commit may be **partially done**. Brief it was working from: replace all mock data; Home from `GET /api/me/status`; SOS with device-generated `clientUuid`, persistent offline queue (AsyncStorage + NetInfo) and SMS fallback; I'm Safe; location sharing every 5 min; Alerts (`/api/me/alerts` + `alert` socket); Family (`/api/family/linked`, links CRUD, `family_status` socket); Safety (nearest shelters); Profile QR `abhedya:person:<personId>`. Run `npx tsc --noEmit` and `npx expo export --platform web` in `mobile/`, then test it in a browser (`npx expo start --web`) and on a phone with `EXPO_PUBLIC_API_URL=http://<laptop-LAN-IP>:4000`.
3. Optional polish: in the dashboard live-events list, flash only newly arrived rows; update the root `README.md`, which still describes the old foundation-only state; consider raising the Vite chunk warning limit for the lazy face-api chunk.
4. If you want the LLM path verified: add the key to `.env`, restart the server, check **System & audit** (provider and model shown), then submit an SOS with a free-text message and see AI triage on the Rescue page.
