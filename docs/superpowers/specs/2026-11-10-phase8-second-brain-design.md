# Phase 8 — Second Brain (Obsidian vault memory) — Design

Status: draft for CEO review. Items marked **(my call)** were decided by the author, not the CEO.

## Intent and why
AI employees forget everything between tasks. The CEO wants them to get better over time, and wants to *see and edit* what they know. So memory is a **vault of plain markdown files on this PC that opens in Obsidian**. The CEO can read, correct and delete notes; employees see the corrected version. Roadmap exit criteria: cross-employee retrieval with source refs, and a passing isolation test.

## Goals
1. A vault folder (path from env, e.g. `AICO_VAULT_PATH`) of markdown notes with YAML frontmatter and `[[links]]`, readable in Obsidian.
2. Three kinds of notes: **lesson**, **decision**, **task outcome** (what worked / what failed on one task).
3. Automatic capture:
   - **Task outcome** note written when a task reaches a terminal status (done/failed), summarising what worked and what failed, from task/session data. Saved automatically, status `unreviewed`.
   - **Decision** note written from a CEO-approved meeting decision report. Saved as `approved` (the CEO already approved the report).
   - **Lesson** notes are proposed by employees (e.g. in outcomes or meetings).
4. **Approval line (decided by CEO):** a lesson **waits for CEO approval** if it would be visible beyond one project or one employee, or if it contradicts an existing note. Everything else saves automatically. Waiting notes use the existing approval-request mechanism and appear where the CEO already approves things.
5. **Retrieval:** before each task starts and before each meeting turn, search the vault for the few most relevant notes the employee is allowed to see, and add them to the prompt with their note names as source refs. Employees do not browse the vault themselves.
6. **Isolation:** a note scoped to project A is never returned for an employee working on project B unless the note is org-wide and approved. Uses the existing `ProjectAccess` check. Needs an automated isolation test.
7. **CEO edits are honored:** the index re-syncs from files (file changes and/or a re-index command); an edited or deleted note changes what is retrieved. Deleted notes are never returned.
8. A web "Memory" view: list/search notes, filter by status/kind/project, see which notes were used for a task or meeting turn (source refs), approve/reject waiting notes.

## Non-goals
- Employees rewriting their own system prompts or skills automatically. Learning in this phase = write notes + retrieve notes. The CEO may change prompts by hand after reading notes.
- Employee-to-employee free chat, voice, attachments.
- Syncing the vault to the cloud or other machines; multi-user Obsidian editing.
- A separate memory microservice (the architecture doc allows one; not needed yet).

## Anti-goals (a failure even if it "works")
- An unreviewed or contradicting note silently shaping other projects' work.
- The CEO being flooded with approvals (the approval line above exists to prevent this).
- Index and files disagreeing so retrieval returns text the CEO has deleted or changed.
- A secret (API key, password, token) written into a note.

## Constraints
- Existing stack: Laravel API, Postgres 16 + pgvector, Redis, worker-manager, React web. Build on it; no new service. **(my call)**
- Windows PC, limited RAM; no heavy local model.
- The vault is the source of truth; the database is a rebuildable index. Anything in the DB must be re-creatable from the files.
- Notes must be safe to open in Obsidian: no proprietary format; frontmatter fields are stable.

## Decisions on the how
- **Layout (my call):** `vault/org/…` (org-wide, approved only), `vault/projects/<project-key>/…`, `vault/employees/<employee-id>/…` (private to that employee). Filename = slug + short id. Frontmatter: `id, kind, scope, scope_id, status (unreviewed|proposed|approved|rejected), confidence, source_refs (task/meeting/session ids), created_by, created_at`.
- **Search (my call):** start with Postgres full-text search (works offline, no model dependency) behind an interface; add pgvector semantic search when an embedding source exists (e.g. through the OmniRoute gateway). The `memory_records`/`memory_embeddings` tables in `DATABASE_DESIGN.md` are the reference schema; trim to what this phase uses.
- **Index record:** `memory_records` row per note (path, content hash, scope, status, source refs) so retrieval can filter by scope/status in SQL before returning text.
- **Retrieval limits (my call):** top 5 notes, hard character cap in the prompt, unreviewed notes allowed only inside their own project/employee scope, labelled "unreviewed" in the prompt.
- **Secrets (my call):** simple pattern scan before writing a note; a match blocks the write and logs it.
- **Visibility to employees (my call):** employees reach memory only through the API/worker retrieval step, not by filesystem access.

## Left to the builder
File-watching vs. re-index command, exact note body templates, ranking/tie-breaking, prompt wording for outcome summaries, how contradiction is detected (simple heuristic acceptable: same scope + near-duplicate title/keywords with differing content), web view layout, migration details.

## Exit criteria
1. A finished task creates an outcome note; an approved meeting report creates a decision note.
2. A cross-project lesson stays pending until the CEO approves it; a project-scoped one does not.
3. Retrieval for an employee returns notes with source refs, and the prompt for the next task/meeting turn includes them.
4. Isolation test: project-A notes never appear for project-B work; employee-private notes never appear for other employees.
5. Editing a note file changes retrieval; deleting it removes it.
6. Memory view in the web app works; all existing test suites stay green.

## Calls made after the builder check (author's calls, CEO to confirm while reading)
- **Scope rule:** the proposing employee declares scope; default is the narrowest (their project, or themselves if no project). The system never widens scope on its own — widening a note to org/department/multi-project always creates an approval request. Outcome and decision notes are always scoped to the task's/meeting's project (a task or meeting with no project → employee scope). A meeting spanning several projects writes one decision note per project.
- **Approval state lives in the file's frontmatter** (so the DB stays rebuildable). The approval request in the DB is the CEO's inbox item; approving it rewrites `status` in the file. Rejected notes are kept with `status: rejected` and never retrieved.
- **How employees propose lessons:** the task/meeting prompt asks for an optional fenced `lesson` block (title, body, requested scope) at the end of the output; the API parses it. Task outcome summaries are deterministic from task/session data (no extra model call this phase). A missing or malformed lesson block is simply ignored.
- **Retrieval filter is SQL first, ranking second:** only `approved` notes in scope, plus `unreviewed` notes inside the employee's own project/employee scope. `proposed` (pending) and `rejected` are never returned. Ranking query = task title + description (not the whole prompt).
- **Identity keys:** project key must be stable; builder verifies against the existing schema and `ProjectAccess` and extends `ProjectAccess` only if it cannot answer org-wide / employee-private visibility.
- **Where it runs:** API and worker run natively on the PC (Windows), the vault is a normal folder. The API owns all vault writes. Re-index is a command plus a sync-on-search check of file hashes (no file watcher this phase).
- **Usage record:** a small table records which notes were retrieved for which task/meeting turn, kept as long as the task/meeting.
- **Secrets:** a match is redacted (masked) and the write continues; the event is logged. The same scan runs on CEO-edited files at re-index, masking only the index copy, never the CEO's file.

## CEO decision (confirmed)
- **A CEO edit in Obsidian counts as approval.** Setting `status: approved` or widening `scope` in a note's frontmatter is treated exactly like clicking approve in the web app: the index accepts it, any matching pending approval request is closed as approved, and an audit entry records it as a CEO file edit. (Employees and the system can never do this; only edits made to the vault files directly are trusted, and the vault is not reachable by employees.)
- CEO-created notes (no `created_by` employee) are allowed and default to `approved`.
