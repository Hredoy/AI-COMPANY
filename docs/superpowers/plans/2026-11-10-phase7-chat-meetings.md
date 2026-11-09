# Phase 7 Chat and Meeting Orchestrator — Implementation Plan

> **For agentic workers:** execute inline task-by-task with TDD (failing test first, watch it fail, implement). Steps use checkbox syntax.

**Goal:** The CEO can chat with an employee (persistent) and run a turn-based meeting between employees of a project that ends in a decision report; **only a CEO approval turns action items into tasks**. The office shows employees in the meeting and who is speaking. Every message says where it came from: a person, a real model, or a simulation.

**Defaults chosen (user said "move to next phase"; each is my call):**
- **Truthful sources.** Each message has `source` = `human | model | simulated`. The UI badges `simulated`. A reply is never presented as model output unless a model produced it. Failed replies are stored as failed (with the reason), not hidden.
- **Responder interface** `EmployeeResponder::reply(Employee, string $system, array $messages, string $kind): Reply{text, cents, source}` with two implementations: `WorkerTurnResponder` (real: worker-manager `POST /turns`, a no-tools single-turn run through the existing profiles/scheduler/guard) and `ScriptedResponder` (deterministic, labelled simulated; used by tests and demo mode). Selected by `CHAT_RESPONDER=worker|scripted`; default `worker`; `scripts\dev.ps1 -Demo` sets `scripted`.
- **Meetings advance one turn per call** (`POST /meetings/{id}/advance`), so a meeting is resumable and visible turn by turn (the web runs it in a loop). No long HTTP requests, no queue worker needed.
- **Report is editable before approval.** The facilitator turn asks for a JSON report; strict validation; on malformed output the report stays `draft` with the raw text kept and the CEO writes/edits it. Approval creates the tasks (state `created`, origin `meeting`) exactly once; rejection creates none.
- **Truthful presence.** An employee with an active agent session cannot be added to a meeting (409). Joining/leaving publish `employee.meeting.joined|left` (existing types); each turn publishes a new `employee.meeting.turn` (added to the PHP list, `packages/events` and the reducer) so the office can show the speaker.
- **Budget.** Meeting turns are checked against and recorded on the project budget (`BudgetService`), with an idempotency key per turn; a spent budget blocks `advance` (409). Direct chat has no project and is not budget-gated in this phase (recorded as a known gap).
- Not in this phase: employee-to-employee free chat, multiple concurrent speakers, voice, attachments, 3D speaker animation beyond a marker/label, memory/learning (Phase 8).

## Global Constraints
- Roles: `ceo,admin,manager` create/run/cancel meetings and chat; `viewer` read-only. Only the **CEO** approves or rejects a report. Participants must be active members of the meeting's project (`ProjectAccess`).
- Meeting states `planned > running > completed | cancelled`; report states `none > draft > pending_approval > approved | rejected`. Invalid transitions 409. `advance` on a non-running meeting 409; turns follow the fixed order (round-robin by participant `position`, `rounds` rounds, then the facilitator report turn).
- A turn is stored once: `advance` holds a row lock and a `(meeting_id, seq)` unique key; a failed responder call stores a `failed` message and does **not** advance past that speaker silently (the meeting pauses with `last_error`; `POST /meetings/{id}/retry` repeats it).
- Approval is idempotent: the second approve returns the same tasks; tasks are created only on the first approve; every created task links back (`meeting_id` in the task event meta).
- No secrets in prompts or stored messages beyond what the user typed; the employee system prompt is the approved `employee_prompts` row; participants' messages are plain text (HTML-escaped on render).

## Review Focus
- Approve twice / approve a rejected report / approve without a report / viewer or manager approving.
- Employee with a running session invited; employee deactivated mid-meeting; project budget exhausted mid-meeting.
- Responder failing or returning junk JSON for the report; two `advance` calls at once.
- Events: joined for each participant on start, left for each on completion/cancel, never left dangling after a failure path.

## File Structure
```
apps/api/database/migrations/*  conversations, conversation_messages, meetings, meeting_participants, meeting_messages, meeting_reports
apps/api/app/Models/{Conversation,ConversationMessage,Meeting,MeetingParticipant,MeetingMessage,MeetingReport}.php
apps/api/app/Services/Chat/{EmployeeResponder,Reply,ScriptedResponder,WorkerTurnResponder,ChatService}.php
apps/api/app/Services/Meetings/MeetingService.php
apps/api/app/Http/Controllers/{ChatController,MeetingController}.php
packages/events/src/{types,reducer}.ts  (+ EventPublisher::TYPES)
packages/execution-engine + services/worker-manager  (chat class, POST /turns)
apps/web/src/views/{Chat,Meetings}.tsx
```

### Task 1: Chat (Laravel)
Files: migrations `conversations` (kind `direct`, employee_id, created_by), `conversation_messages` (conversation_id, seq, author_type `ceo|employee|system`, author_id, body, source, status `ok|failed`, error?, cost_cents); `EmployeeResponder`, `Reply`, `ScriptedResponder`, `ChatService`; `ChatController` (`GET /conversations`, `POST /employees/{employee}/conversation` (get-or-create), `GET /conversations/{c}/messages`, `POST /conversations/{c}/messages`). Tests `ChatTest.php`.
- [ ] Failing tests: `ceo_message_is_stored_and_employee_reply_is_stored_with_its_source`, `scripted_replies_are_always_marked_simulated`, `responder_failure_stores_a_failed_message_and_returns_it_without_a_5xx`, `inactive_employee_cannot_be_chatted_with`, `viewer_can_read_but_not_post`, `messages_are_ordered_by_seq_and_empty_body_is_422`, `get_or_create_conversation_is_idempotent`, `unknown_ids_are_404`, `reply_uses_the_approved_employee_prompt_as_system_text`.
- [ ] Run (FAIL) → implement → run (PASS) → commit.

### Task 2: Meetings core and events (Laravel + events package)
Files: migrations `meetings`, `meeting_participants`, `meeting_messages`; `MeetingService` (create, start, advance, cancel); new event type `employee.meeting.turn` in `EventPublisher::TYPES`, `packages/events/src/types.ts`, reducer (speaker label, status stays `in_meeting`); `MeetingController` (`POST /projects/{p}/meetings`, `GET /meetings`, `GET /meetings/{m}`, `POST /meetings/{m}/start|advance|retry|cancel`). Tests `MeetingTest.php` + events package tests.
- [ ] Failing tests: `create_requires_2_to_8_active_project_member_participants_and_a_goal`, `employee_with_an_active_session_cannot_join_409`, `start_publishes_joined_for_every_participant_and_sets_running`, `advance_runs_round_robin_turns_in_order_then_stops_after_the_rounds`, `each_turn_publishes_meeting_turn_and_stores_one_message`, `concurrent_or_repeated_advance_never_duplicates_a_turn`, `failed_turn_pauses_with_last_error_and_retry_repeats_it`, `budget_exhausted_blocks_advance_409`, `cancel_and_completion_publish_left_for_everyone`, `viewer_read_only`; events: `turn_event_keeps_in_meeting_and_names_the_speaker`, `php_and_ts_event_types_still_match`.
- [ ] Run (FAIL) → implement → run (PASS) → commit.

### Task 3: Decision report and CEO approval (Laravel)
Files: migration `meeting_reports` (meeting_id unique, status, summary, decisions jsonb, action_items jsonb, raw text, decided_by, decided_at, created_task_ids jsonb); facilitator turn builds the report (JSON, strict validation); `PATCH /meetings/{m}/report` (edit, ceo/admin/manager), `POST /meetings/{m}/report/approve|reject` (CEO only). Tests `MeetingReportTest.php`.
- [ ] Failing tests: `facilitator_turn_creates_a_pending_approval_report_from_valid_json`, `malformed_json_leaves_a_draft_with_the_raw_text`, `only_the_ceo_approves_or_rejects_manager_gets_403`, `approval_creates_tasks_once_with_origin_meeting_and_links_back`, `approving_twice_returns_the_same_tasks`, `rejection_creates_no_tasks_and_cannot_be_approved_later`, `no_tasks_exist_before_approval`, `editing_is_refused_after_a_decision`, `action_items_are_validated_and_capped`, `approve_without_a_report_is_409`.
- [ ] Run (FAIL) → implement → run (PASS) → commit.

### Task 4: Real turns through the runtime (execution-engine + worker-manager + Laravel)
Files: `chat` task class (no tools, `maxTurns: 1`, no worktree: a scratch dir), `POST /turns` on the control API (synchronous: acquires a profile via the dispatcher, runs the runner, returns `{text, cents}` or an error), `WorkerTurnResponder` (HTTP, `X-Internal-Key`, timeout 120 s). Tests with `FakeRunner` and `Http::fake`.
- [ ] Failing tests (TS): `chat_class_has_no_tools_and_one_turn`, `turns_endpoint_requires_the_key_and_validates_the_body`, `turn_returns_text_and_cost_from_the_runner`, `turn_runner_failure_is_a_502_with_the_reason_not_a_hang`, `turn_waits_for_a_free_profile_but_gives_up_after_the_deadline`, `chat_does_not_touch_any_worktree`.
- [ ] Failing tests (PHP): `worker_turn_responder_posts_system_and_messages_and_marks_source_model`, `worker_down_is_a_failed_reply`, `no_key_or_url_refuses_before_sending`.
- [ ] Run (FAIL) → implement → run (PASS) → commit. **Real-model verification stays pending a working profile.**

### Task 5: Web (Chat, Meetings)
Files: `views/Chat.tsx`, `views/Meetings.tsx` (+ tests), nav tabs. Chat: pick employee, history with source badges (`simulated`, `model`, `failed`), send. Meetings: create (project, goal, participants, rounds), Run (loop `advance` with a visible speaker), transcript, report editor, CEO-only Approve/Reject, created tasks shown.
- [ ] Failing tests: `chat_shows_simulated_and_failed_badges_and_posts_messages`, `viewer_cannot_send`, `meeting_runner_calls_advance_until_done_and_shows_the_speaker`, `report_approval_buttons_only_for_the_ceo`, `errors_from_the_api_are_shown`.
- [ ] Run (FAIL) → implement → run (PASS) → commit.

### Task 6: Phase 7 gate and live scenario
- [ ] All suites, typechecks, build. Update `scripts\dev.ps1 -Demo` to set `CHAT_RESPONDER=scripted`.
- [ ] Live scenario (demo mode): chat with BE-001 (reply labelled simulated), create a meeting with 3 participants, run it turn by turn watching `in_meeting` + speaker in the office feed, report pending approval, no tasks yet, CEO approves, tasks appear once, office back to previous status; cancel path; clean up.
- [ ] Update `DEVELOPMENT_STATUS.md`, `ARCHITECTURE.md`, roadmap; commit.

## Self-Review
- Out of scope: free employee-to-employee chat, voice/attachments, 3D animation, memory (Phase 8), QA/security (Phase 9), GitHub (Phase 10).
- Risk: the real model path (profile login / gateway) is unverified, so the live scenario uses the labelled scripted responder; real turns are verified only with fakes.
