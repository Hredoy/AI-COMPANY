# Phase 10 GitHub PRs and Protected-Merge Approval Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task.

**Goal:** Task work reaches GitHub as a pull request; merging into a protected branch needs an approved CEO `pr_merge` request bound to the exact head sha.

**Architecture:** `GitHubClient` boundary (Null/Fake/Http, like Plane). `PullRequestService` owns open/refresh/requestMerge/executeMerge under a row lock, re-checking the Phase 9 release gate and head sha at execution. Approval type `pr_merge` is decided through the existing `/approvals/{id}/approve|reject` (CEO only); approval executes the merge exactly once.

**Tech Stack:** Laravel 12 / PHP 8.4 / PHPUnit / Postgres; React + Vitest.

**Spec:** `docs/superpowers/specs/2026-11-10-phase10-github-merge-approval-design.md`

## Global Constraints
- Token only from `config('github.token')` (env `AICO_GITHUB_TOKEN`); never stored, returned, audited, evented, logged. Any GitHub error text goes through `App\Services\Memory\SecretScanner` (redact) before storing/returning.
- No token → `NullGitHubClient`: every call throws `GitHubUnavailable` → HTTP 503 `github_unavailable`. Never record success.
- Error shape `{error:{code,message,details?}}`. Follow existing patterns (Plane client + binding in `AppServiceProvider`, `FindingService::blocking`, `Audit::record`, `HireController` approve/reject branching, `role:` middleware).
- Open/merge-request/refresh routes: roles `ceo,admin,manager`. Approve/reject: CEO only (existing routes).
- PR eligible only when its task status is `awaiting_approval` or `done`.
- Statuses: `open|merge_pending|merged|closed|failed`. Approval type `pr_merge`.

## Review Focus
- Manager merging a protected base by any route/retry must never merge without approved `pr_merge` whose `head_sha` equals GitHub's current sha at merge time.
- Double approve / concurrent approve+merge merges once (second → 409).
- GitHub error text containing a token-like string is redacted in responses and DB.
- Unconfigured GitHub reports `github_unavailable`, records nothing as merged.
- Open critical/high finding added after approval still blocks the merge.

---

### Task 1: GitHub boundary
**Files:** Create `config/github.php`, `app/Services/GitHub/{GitHubClient,NullGitHubClient,FakeGitHubClient,HttpGitHubClient,GitHubUnavailable,GitHubError}.php`; Modify `app/Providers/AppServiceProvider.php`, `.env.example` (`AICO_GITHUB_TOKEN=`); Test `tests/Unit/GitHubClientTest.php`.

**Interfaces — Produces:**
```php
interface GitHubClient {
  /** @return array{number:int,url:string,head_sha:string} @throws GitHubError|GitHubUnavailable */
  public function openPullRequest(string $fullName, string $head, string $base, string $title, string $body): array;
  /** @return array{state:string,merged:bool,head_sha:string,url:string} state: open|closed */
  public function getPullRequest(string $fullName, int $number): array;
  /** merges only if GitHub's head equals $sha. @return array{merged:bool,sha:?string} @throws GitHubError */
  public function mergePullRequest(string $fullName, int $number, string $sha): array;
}
```
`GitHubUnavailable`/`GitHubError` are exceptions (`GitHubError` has `statusCode`, message already redacted by the throwing client). Binding: Http when token set, else Null.

- [ ] Tests: Null throws `GitHubUnavailable` on all three; `HttpGitHubClient` with `Http::fake` — open posts to `/repos/{o}/{r}/pulls` with `Authorization: Bearer`, maps number/html_url/head.sha; merge `PUT .../pulls/{n}/merge` sends `sha`; a 422/409 response becomes `GitHubError` whose message has a `ghp_`-style token and the configured token replaced by `[redacted]`; Fake records calls, lets tests set `headSha`, `state`, `failWith`, and simulates sha mismatch (merge with stale sha throws `GitHubError` 409 and does not merge).
- [ ] Implement per the interface (paths unverified vs live GitHub — say so in a class docblock).
- [ ] Run `php artisan test --filter=GitHubClient`; commit.

### Task 2: Pull request records, open and refresh
**Files:** Create migration `2026_11_13_100000_create_pull_requests_table.php`, `app/Models/PullRequest.php`, `app/Services/GitHub/PullRequestService.php`, `app/Http/Controllers/PullRequestController.php`; Modify `routes/api.php`; Test `tests/Feature/PullRequestOpenTest.php`.

**Interfaces — Produces:**
Table `pull_requests`: uuid id; `task_id` fk; `repository_id` fk project_repositories; `branch`, `base_branch`; `number` nullable int; `url` nullable; `head_sha` nullable; `status` default `open` with CHECK; `opened_by`, `merged_by` nullable uuid; `merge_approval_id` nullable uuid; `merge_error` nullable text; `source` (`github`|`simulated`) ; timestamps; partial unique index on (`task_id`,`repository_id`) WHERE status IN ('open','merge_pending').
`PullRequestService`: `open(Task $task, ?ProjectRepository $repo, User $by): PullRequest` (idempotent: returns existing open one; branch = latest `agent_sessions.branch` for the task — if none → `PullRequestRefused` 409 `no_branch`; task status not awaiting_approval/done → 409 `invalid_state`; repo defaults to the project's first repository; base = repo default_branch; title/body from task title/description; `source` = `simulated` when client is `FakeGitHubClient` else `github`; audit `pr.open`). `refresh(PullRequest $pr): PullRequest` (sync head_sha/status from GitHub; merged/closed outside the platform → status set, audit `pr.refresh`; closing auto-rejects a pending `pr_merge` approval for it with audit).
Routes (role ceo,admin,manager): `GET /tasks/{task}/pull-requests` (any authed role), `POST /tasks/{task}/pull-requests` (optional `repository_id`), `POST /pull-requests/{pr}/refresh`.

- [ ] Tests: opens PR for awaiting_approval task using Fake (assert recorded head/base, row fields); second open returns same row, no second client call; task in `in_progress` → 409 invalid_state; no session branch → 409 no_branch; Null client → 503 github_unavailable and no row; viewer role → 403; refresh of externally merged PR sets `merged` and refresh of closed PR auto-rejects its pending approval.
- [ ] Implement; run filter; commit.

### Task 3: Merge request, CEO approval, guarded execution
**Files:** Modify `PullRequestService`, `PullRequestController`, `routes/api.php`, `app/Http/Controllers/HireController.php` (`pr_merge` branches in approve and reject); Test `tests/Feature/PullRequestMergeTest.php`.

**Interfaces — Produces:**
`requestMerge(PullRequest $pr, User $by): array{0:'merged'|'approval_required',1:PullRequest|ApprovalRequest}`; `executeMerge(PullRequest $pr, User $by, ?ApprovalRequest $approval): PullRequest`; `approveMerge(ApprovalRequest $a, User $ceo): bool` / `rejectMerge(ApprovalRequest $a, User $ceo): bool` (false → controller returns 409 `not_pending`).
Route `POST /pull-requests/{pr}/merge` (role ceo,admin,manager): returns 200 `{data: pr}` when merged directly (unprotected), 202 `{error:{code:'approval_required',...},data:{approval}}` when protected. Protected = `base_branch` in repository `protected_branches`.
Rules in `executeMerge` (single DB transaction, `lockForUpdate` on the PR row, then task): status must be `open` (else 409 `invalid_state`); `FindingService::blocking($task)` non-empty → `ReleaseBlocked` 409 `release_blocked` with findings; fetch GitHub head sha: if `!= pr.head_sha` (or `!= approval.payload.head_sha`) → refuse 409 `head_changed`, store `merge_error`, mark approval unusable (payload `void_reason`, status `rejected`, audit); set `merge_pending`; call client merge with the sha; success → `merged`, `merged_by`, `merge_approval_id`, audit `pr.merge`, publish no extra event; `GitHubError` → status back to `open`, `merge_error` (redacted); `GitHubUnavailable` → 503. Protected base: `executeMerge` throws unless an `approved` `pr_merge` approval for this PR with matching sha is passed in — direct call without it is refused 403 `approval_required` (defence in depth).
`requestMerge` for protected: create/return the single pending `pr_merge` approval (idempotency_key `pr-merge:{pr.id}:{head_sha}`; payload: pr_id, number, url, base, head_sha, task_key/title; requested_by = user id); audit `pr.merge.request`. Approving a `pr_merge` approval (via existing endpoint → `approveMerge`): atomically mark `approved` (409 if not pending), then `executeMerge` with it; a failed execution leaves the approval `approved` but PR shows `merge_error` and the response carries the error code. Reject marks rejected, PR stays open.
Approvals hardening: `HireController::approve/reject` write `Audit::record('approval.approve|reject', $approval, 'allowed', ['type'=>...])` for all types.

- [ ] Tests: unprotected direct merge by manager merges and records; protected request → 202, nothing merged, Fake merge not called; repeat request → same approval id; manager cannot approve (403); CEO approve merges once with the approved sha, second approve → 409, Fake merge called once; sha change before approval → refused `head_changed`, not merged, approval void; open critical finding added after approval → `release_blocked`, not merged (both protected and unprotected); GitHubError 409 → PR back to `open` with redacted `merge_error`; Null client → 503; direct service call `executeMerge` on protected PR without approval → refused; reject keeps PR open; approval audit rows exist for hire/budget/memory/pr_merge approve (one assertion over a pr_merge and one over a hire).
- [ ] Implement; run filter; commit.

### Task 4: Exit-criteria and secret-leak tests
**Files:** Test `tests/Feature/GitHubExitCriteriaTest.php`.

- [ ] One end-to-end test per spec exit criteria 1–6 using the HTTP API and Fake client (set a token-like secret string in config `github.token` and `FakeGitHubClient->failWith` message containing it; assert that string never appears in any response body, `audit_logs.meta`, `pull_requests` row, or `approval_requests.payload`). Include: viewer/manager cannot reach CEO-only decisions on `pr_merge`; every roles × `/approvals/{id}/approve` check for a `pr_merge` approval.
- [ ] Run; commit.

### Task 5: Web pull request panel
**Files:** Modify `apps/web/src/api.ts` (or existing client file — match where `findings` client calls live), `packages/shared-types` (`PullRequestInfo`, extend approval payload type if typed), `apps/web/src/views/Tasks.tsx`; Create `apps/web/src/views/PullRequests.tsx`, `PullRequests.test.tsx`.

- [ ] Panel lazy-mounted per expanded task row beside Findings (same guards: stale-response, double-click, role gating: write controls only for ceo/admin/manager): lists PRs (number link, branch→base, status badge, simulated label, `merge_error`); buttons Open PR (only when task is awaiting_approval/done), Refresh, Merge; on 202 shows "Waiting for CEO approval" with the approval id; 503 shows "GitHub not configured". CEO sees merge approvals in the existing approvals surface if one exists; otherwise add `pr_merge` rendering (PR #, base, sha short, link) to the place approvals are listed (find it with Grep `approvals`).
- [ ] Vitest tests: renders list, open→refetch, merge 202 shows waiting text, 503 shows not-configured, viewer sees no buttons, double click sends one request. Run `pnpm --filter ./apps/web test`; commit.

### Task 6: Docs
**Files:** Modify `DEVELOPMENT_STATUS.md`, `docs/architecture/ARCHITECTURE.md` (new §20 GitHub and merge approval incl. limits), `docs/architecture/IMPLEMENTATION_ROADMAP.md` (phase 10 row: implemented/pending), `.env.example`.

- [ ] State plainly: REST paths unverified live; branch push not automated; no webhooks/CI gating; token-based. Update test counts after running full suites (API, web, `pnpm -r build`). Commit.
