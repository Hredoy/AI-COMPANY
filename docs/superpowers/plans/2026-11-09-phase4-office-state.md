# Phase 4 Event Bus and Office-State Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A server-authoritative office-state service that consumes events from a Redis stream, keeps each employee's state, and pushes snapshot + deltas over WebSocket, so the 3D office shows truthful status, handles disconnects (stale badge, polling fallback, reconnect), and never animates anything no event caused.

**Architecture:** `packages/events` holds the event envelope and a pure reducer (shared, unit-tested). `services/office-state` (Node/TS) reads stream `aico:events`, dedupes by event id, applies the reducer, stores state in Redis, expires leases, and serves WebSocket + HTTP snapshot on 127.0.0.1:15103. Laravel publishes events to the stream (`EventPublisher`) and exposes a flagged manual-injection endpoint for testing. The web client merges roster (API) with state (service) and renders poses.

**Tech Stack:** Node 24, TypeScript strict, Vitest, `ws`, `ioredis`; Laravel 13 + predis; React/R3F.

**Spec:** `docs/architecture/VIRTUAL_OFFICE_DESIGN.md` §5, `ARCHITECTURE.md` §8; master prompt §3 of the 3D-office change request.

## Global Constraints
- State is derived only from events; the client never decides status. Missing state = "available" (no session known) and the UI says whether the feed is live or stale.
- Event envelope v1: `{v:1, id:uuid, type, occurred_at:ISO, origin, employee_id:"BE-001", data:{...}}`. Unknown types are ignored and counted, never crash the service.
- Statuses: `available | working | waiting | blocked | in_meeting | offline`. `session.completed` => `available` with `last_outcome:"implementation_finished_awaiting_review"`; no state or pose may read "done/approved".
- Duplicate event ids are applied once; events older than an employee's last state change are ignored (heartbeats excepted).
- Lease: a `working|waiting|blocked` employee with no event or heartbeat for `OFFICE_LEASE_SECONDS` (default 90) becomes `offline` with `reason:"lease_expired"`.
- Manual injection (`POST /api/v1/office/events`) exists only when `OFFICE_ALLOW_MANUAL_EVENTS=true`, is ceo/admin only, stamps `origin:"manual"`, and the UI badges such states "manual test".
- Service binds 127.0.0.1:15103; WebSocket clients must authenticate with a valid API bearer token (verified against Laravel `/api/v1/auth/me`) before receiving anything.
- No secrets in code; Redis password via env (`REDIS_PASSWORD`).

## Review Focus
- Same event delivered twice → one state change.
- Out-of-order event (older than current state) → ignored.
- Heartbeat for an offline employee → does not resurrect them.
- WebSocket client without or with an invalid token → no snapshot, connection closed.
- Service restart → state rebuilt from stream/Redis, clients reconnect and receive a fresh snapshot.
- Malformed JSON / unknown type / unknown employee in the stream → skipped and counted; consumer keeps running.
- Client with socket down → stale badge shown, HTTP polling continues, never displays "Live".

## File Structure
```
packages/events/            (@aico/events: types.ts, reducer.ts, leases.ts, index.ts, tests)
services/office-state/      (package.json, tsconfig, src/{config,store,bus,auth,server,main}.ts, tests)
apps/api/app/Services/EventPublisher.php, apps/api/app/Http/Controllers/OfficeEventController.php, config/office.php
apps/web/src/office/{useOfficeState.ts,pose.ts,Avatar.tsx(update)}, views/Directory.tsx(update)
scripts/office-state.ps1
```

---

### Task 1: Event contracts and reducer (`packages/events`)
**Files:** create the package; Test `reducer.test.ts`, `leases.test.ts`.
**Interfaces:** `type OfficeEvent`; `type EmployeeState = {employee_id; status; activity; task_ref|null; project_key|null; blocker|null; last_outcome|null; reason|null; origin; since; last_heartbeat; updated_at}`; `reduce(prev: EmployeeState|undefined, ev: OfficeEvent): EmployeeState|null` (null = ignored); `expireLeases(states: Record<string,EmployeeState>, nowMs: number, leaseMs: number): EmployeeState[]` (returns changed states); `parseEvent(raw: unknown): OfficeEvent|null`.
- [ ] Failing tests: `started_sets_working_with_task_and_project`, `completed_becomes_available_with_review_outcome_never_done`, `blocked_sets_blocker_and_unblocked_resumes`, `older_event_than_state_is_ignored`, `heartbeat_updates_lease_only`, `heartbeat_does_not_resurrect_offline`, `unknown_type_returns_null`, `parseEvent_rejects_malformed_and_wrong_version`, `lease_expiry_marks_working_offline_after_threshold_not_before`, `available_and_in_meeting_not_expired_by_lease_rules` (in_meeting excluded, available never expires).
- [ ] Run (FAIL) → implement → run (PASS) → commit.

### Task 2: Store and bus consumer
**Files:** `services/office-state/src/{config,store,bus}.ts`; Tests `store.test.ts`, `bus.test.ts` (real Redis on 127.0.0.1:15379 with a random key prefix, deleted after).
**Interfaces:** `StateStore { get(id); all(): Record<string,EmployeeState>; put(s); markSeen(eventId): Promise<boolean> }` (Redis impl + in-memory impl); `Bus.start(handler)` reads `aico:events` with `XREAD` from the last stored stream id, calls `handler(ev)` per valid event, stores last id, counts `{applied, duplicates, ignored, invalid}`.
- [ ] Failing tests: `duplicate_event_id_applied_once`, `invalid_json_and_unknown_type_counted_and_skipped_consumer_keeps_running`, `restart_resumes_after_last_stream_id_without_reapplying`, `state_survives_store_reconstruction`.
- [ ] Run (FAIL) → implement → run (PASS) → commit.

### Task 3: WebSocket and HTTP server
**Files:** `src/{auth,server,main}.ts`; Test `server.test.ts` (ephemeral port, fake token verifier, in-memory store).
**Interfaces:** client sends `{type:"auth", token}`; server replies `{type:"snapshot", seq, server_time, employees}` then `{type:"delta", seq, employee}`; `GET /snapshot` (Bearer) returns the same snapshot; `verifyToken(token): Promise<boolean>` calls Laravel `/api/v1/auth/me`. Lease sweeper runs every 10 s and emits deltas.
- [ ] Failing tests: `unauthenticated_socket_gets_nothing_and_is_closed`, `invalid_token_closed`, `valid_token_receives_snapshot_then_delta_on_event`, `http_snapshot_requires_bearer`, `new_client_after_events_gets_current_snapshot`, `lease_sweep_emits_offline_delta`, `seq_is_monotonic`.
- [ ] Run (FAIL) → implement → run (PASS) → commit.

### Task 4: Laravel publisher and manual injection
**Files:** `config/office.php` (`allow_manual_events`, `stream`), `app/Services/EventPublisher.php`, `app/Http/Controllers/OfficeEventController.php`, route `POST /api/v1/office/events`; Test `OfficeEventTest.php` (real Redis, stream `aico:events:test`).
**Interfaces:** `EventPublisher::publish(string $type, string $employeeCode, array $data, string $origin, ?string $id = null): string` (XADD JSON field `event`, returns event id).
- [ ] Failing tests: `publish_writes_valid_envelope_to_stream`, `manual_endpoint_403_when_flag_off`, `manual_endpoint_stamps_origin_manual`, `viewer_forbidden_audited`, `unknown_employee_422`, `pending_employee_422`, `same_event_id_twice_publishes_twice_but_consumer_dedupes` (documented), `invalid_type_422`.
- [ ] Run (FAIL) → implement → run (PASS) → commit.

### Task 5: Web client state, poses, stale handling
**Files:** `useOfficeState.ts`, `pose.ts`, update `Avatar.tsx`, `OfficeCanvas.tsx`, `Directory.tsx`, `Office.tsx`; Tests with a fake WebSocket.
**Interfaces:** `useOfficeState(): {states: Record<string,EmployeeState>; connection:"live"|"reconnecting"|"stale"}`; `poseFor(state?: EmployeeState): "idle"|"type"|"sit"|"blocked"|"offline"|"meeting"`; `statusLabel(state?)` returns text and a `manual` flag.
- [ ] Failing tests: `poseFor_maps_each_status_and_never_returns_done`, `snapshot_then_delta_updates_state`, `socket_close_sets_reconnecting_then_stale_and_polls_http`, `reconnect_replaces_state_with_fresh_snapshot`, `directory_shows_real_status_and_manual_test_badge`, `missing_state_shows_available_not_working`.
- [ ] Run (FAIL) → implement (working avatars type, blocked shows marker, offline greyed; available avatars stand beside desk, others seated; straight-line walk to desk on transition) → run (PASS) → commit.

### Task 6: Phase 4 gate and live resilience scenario
- [ ] Run all suites, builds, `scripts/health.ps1`.
- [ ] Live: start service + API + web; inject `session.started`, `blocked`, `completed` through the API and confirm WebSocket deltas via a node script; stop the service → verify the client path reports stale; restart → fresh snapshot. Record results, update docs (`ARCHITECTURE.md` ports/flow, `DEVELOPMENT_STATUS.md`), commit.

## Self-Review
- Coverage: bus, reducer, leases, snapshot/delta/reconnect, auth, flagged injection, truthful poses. Real producers (worker-manager) arrive in Phase 5; `meeting.*` events are accepted but only badge `in_meeting` (movement to the conference room is Phase 7).
- Deferred: durable `office_state_events` history table (Redis stream retained instead), pathfinding-based walking (straight line now), Windows service wrapper for this process.
