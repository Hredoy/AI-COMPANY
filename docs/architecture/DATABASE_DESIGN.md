# Database Design (plan)

PostgreSQL 16 + pgvector. Laravel migrations are the single source of schema. UUID v7 primary keys; `created_at/updated_at`; soft deletes only where recovery is needed. Services read via their own narrow DB roles; cross-service writes go through the owning service's API or events, so each fact has one owner.

## Ownership
| Group | Owner | Key tables |
|---|---|---|
| Organisation | api | organizations, departments, department_roles, reporting_lines, organization_policies |
| Workforce | api | employees, employee_templates, employee_prompts (versioned), employee_skills, employee_tools, employee_permissions, employee_availability, employee_performance, employee_training_records |
| Projects | api | projects, project_repositories, project_environments, project_members, project_dependencies, project_settings, project_budgets, project_documents |
| Tasks | orchestrator | tasks (Plane id + execution metadata only), task_dependencies, task_assignments, task_execution_plans, task_checkpoints, task_events, task_reviews |
| Runtime | worker-manager | agent_sessions, worker_processes, worker_heartbeats, execution_logs, execution_artifacts, execution_costs, execution_recovery_events, worktree_locks |
| Memory | memory | memory_records, memory_sources, memory_documents, memory_embeddings (vector), memory_versions, memory_access_policies, memory_feedback, memory_evaluations |
| Security | cybersecurity | security_audits, security_findings, security_test_runs, security_remediations, security_approvals |
| Integrations | integration svcs | integrations, integration_credentials_metadata (no secrets), plane_webhook_events, github_events, integration_sync_logs |
| Governance | api | approval_requests, approval_decisions, audit_logs (append-only), system_settings, budget_limits, notification_events |
| Office | office-state | office_buildings, office_floors, office_rooms, office_workstations, employee_avatars, avatar_assets, avatar_animations, employee_locations, office_state_events |
| Meetings | meeting | meetings, meeting_participants, meeting_agendas, meeting_messages, meeting_transcripts, meeting_documents, meeting_decisions, meeting_action_items, meeting_approvals, meeting_costs |
| Communication | chat | conversations, conversation_participants, conversation_messages, conversation_contexts, conversation_attachments |
| AI providers | ai-gateway | ai_providers, ai_provider_profiles, ai_model_profiles, ai_routing_policies, ai_fallback_policies, ai_provider_health, ai_usage_records, ai_budget_policies |

## Rules
- Credentials are never stored in tables: only a `secret_ref` pointing at the credential store.
- `memory_records` carry `scope` (org|department|project|employee|task), `scope_id`, `confidentiality`, `confidence`, `status` (proposed|approved|rejected|expired), `source_refs`, `review_at`. Retrieval always joins `memory_access_policies`.
- Plane stays the task source of truth: `tasks` holds `plane_id`, `last_synced_revision`, `origin`, fingerprints, never a competing task model.
- Idempotency: unique `(source, event_id)` on every inbound event table; `execution_*` rows carry an `idempotency_key`.
- Worktree safety: unique constraint on `(repository_id, worktree_path)` where `released_at IS NULL`.
- Indexes follow query paths (project_id + status, employee_id + status, event timestamps, HNSW on embeddings).
- Office state: `employee_locations` is current state; history lives in `office_state_events` (append-only).

Full column-level DDL is produced with the Phase 1–2 migrations, not here, so the docs never drift from the real schema.

## Implemented so far (Phases 1-2, see migrations for exact columns)
users (role, MFA fields) - personal_access_tokens - audit_logs (append-only trigger) - departments - employees (employee_id, status pending|active|inactive, manager_id self-FK replaces a separate `reporting_lines` table) - employee_templates - employee_prompts (versioned: proposed|approved|superseded|rejected) - employee_skills (score nullable until evidence exists) - approval_requests (type, payload jsonb, idempotency_key) - office_rooms - office_workstations (employee_id unique) - employee_avatars (appearance params only).

Phase 3 adds: projects - project_repositories (secret_ref pointer only) - project_environments (production => requires_approval) - project_members - project_dependencies (no-self check, DAG enforced in `ProjectGraph`) - project_budgets (cents; spent_cents updated by atomic increment) - budget_spend_entries (idempotency ledger) - worktree_locks (partial unique index on live rows).
