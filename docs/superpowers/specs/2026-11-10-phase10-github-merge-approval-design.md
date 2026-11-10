# Phase 10 — GitHub pull requests and protected-merge approval — Design

Status: written under "do it yourself" (CEO opted out of questions). Every choice below is **(my call)**; the CEO may overrule on reading.

## Intent
Work that passed QA and security (Phase 9) must reach the real repository without any AI employee, or any manager, being able to merge into a protected branch on their own. Roadmap exit criterion: **a protected merge needs CEO approval.**

## Goals
1. A server-side GitHub boundary (like Plane): `GitHubClient` interface with `HttpGitHubClient` (REST, token from env only), `FakeGitHubClient` (tests/offline), and a `NullGitHubClient` used when no token is configured (every call reports "GitHub not configured" — never pretends to succeed).
2. `pull_requests` records: one per task per repository, with branch, base branch, PR number/url, head sha, status (`open|merge_pending|merged|closed|failed`), who opened/merged, the approval used, last error.
3. **Open PR** (manager+): for a task whose latest session branch exists. Allowed only when the task is in `awaiting_approval` or `done`. Idempotent: one open PR per task+repository.
4. **Merge** (manager+ requests):
   - If the base branch is in the repository's `protected_branches`: create an approval request `pr_merge` (payload: pull request id, number, base, head sha, task key). Nothing merges until the CEO approves it. Re-requesting while one is pending returns the same request.
   - If not protected: manager may merge directly.
   - **Both paths re-check at execution time**, inside one lock on the pull request row: PR still `open`; task has no open critical/high finding (same `FindingService` rule as Phase 9); GitHub's current head sha equals the sha recorded (and, for protected, the sha in the approval). Any mismatch → merge refused, reason recorded, a stale approval is marked unusable (the CEO's approval of old code never covers new code).
5. **CEO approval executes the merge** (approving a `pr_merge` request runs the merge exactly once; a second approve/retry is a 409). Rejecting leaves the PR open.
6. Approvals hardening: every approve/reject of any type is audited with type and subject; a `pr_merge` approval can be decided only while its PR is `open`/`merge_pending`; closing a PR auto-rejects its pending approval; only role `ceo` can decide (already routed; add a test that covers every type).
7. Web: a Pull requests panel in the Tasks row (open PR, merge, status, "waiting for CEO approval" state), and the approvals list shows `pr_merge` details (PR number, base, sha, link).
8. `POST /pull-requests/{id}/refresh` syncs state from GitHub (merged/closed outside the platform is recorded, labelled as such).

## Non-goals (documented as pending)
- Pushing the branch: agents are forbidden to push and the API does not run `git push`. The branch must already be on GitHub (operator pushes, or a later phase adds a worker-side push). Open PR fails with a clear error if GitHub says the branch is missing.
- GitHub webhooks, check-run/CI gating, review comments, auto-merge, branch-protection management, GitHub App auth (a personal/fine-grained token is used).
- Live verification: the REST paths are **unverified** until a real token and repo exist (same status as Plane).

## Anti-goals
- A merge into a protected branch by any path without a matching approved `pr_merge` whose head sha equals the merged sha.
- The token appearing in any API response, audit row, event, log, error text or prompt.
- Two concurrent approve/merge calls merging twice.
- A failed or unconfigured GitHub call reported as success.

## Constraints
- Build on existing: `ProjectRepository` (`full_name`, `default_branch`, `protected_branches`), `ApprovalRequest`, `TaskService` gate, `FindingService`, `Audit`, `EventPublisher`, role middleware.
- Config `config/github.php`: `api_url` (default `https://api.github.com`), `token` (env `AICO_GITHUB_TOKEN`). No token → Null client.
- Errors from GitHub are passed through `SecretScanner` before being stored or returned.

## Left to the builder
Migration column details, route names, error codes (use existing `{error:{code,message}}` shape; `release_blocked`, `invalid_state`, `github_unavailable`, `approval_required` 202), web layout, exact GitHub REST calls (`POST /repos/{o}/{r}/pulls`, `GET /repos/{o}/{r}/pulls/{n}`, `PUT /repos/{o}/{r}/pulls/{n}/merge` with `sha`).

## Exit criteria
1. Manager merge into a protected base returns approval_required and merges nothing; CEO approval merges once; second approval/retry → 409.
2. Head sha changes after approval → merge refused, approval unusable.
3. Open critical/high finding at merge time blocks (protected and unprotected).
4. Unprotected base: manager merges directly (gate still applies).
5. Unconfigured GitHub: all operations report `github_unavailable`, nothing recorded as merged.
6. Token never appears in any response/audit/event in tests.
7. Web panel works; all existing suites green.
