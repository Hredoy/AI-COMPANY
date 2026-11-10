<?php

namespace App\Services\GitHub;

use App\Models\AgentSession;
use App\Models\ApprovalRequest;
use App\Models\ProjectRepository;
use App\Models\PullRequest;
use App\Models\Task;
use App\Models\User;
use App\Services\Audit;
use App\Services\FindingService;
use App\Services\ReleaseBlocked;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Support\Facades\DB;

class PullRequestService
{
    public function __construct(private GitHubClient $github, private FindingService $findings)
    {
    }

    public function open(Task $task, ?ProjectRepository $repo, User $by): PullRequest
    {
        if (! in_array($task->status, ['awaiting_approval', 'done'], true)) {
            throw new PullRequestRefused('invalid_state', "Task is {$task->status}; a pull request needs it awaiting approval or done.");
        }
        $repo ??= ProjectRepository::where('project_id', $task->project_id)->orderBy('created_at')->orderBy('id')->first();
        if (! $repo || $repo->project_id !== $task->project_id) {
            throw new PullRequestRefused('no_repository', 'The project has no repository.', 422);
        }
        $orphan = null;
        $pr = DB::transaction(function () use ($task, $repo, $by, &$orphan) {
            Task::whereKey($task->id)->lockForUpdate()->first();
            $existing = $this->active($task, $repo);
            if ($existing) {
                return $existing;
            }
            $branch = AgentSession::where('task_id', $task->id)->where('repository_id', $repo->id)->orderByDesc('created_at')->value('branch');
            if (! $branch) {
                throw new PullRequestRefused('no_branch', 'No agent session branch exists for this task and repository.');
            }
            $r = $this->github->openPullRequest($repo->full_name, $branch, $repo->default_branch, $task->title, (string) $task->description);
            try {
                $pr = DB::transaction(fn () => PullRequest::create([
                    'task_id' => $task->id, 'repository_id' => $repo->id, 'branch' => $branch, 'base_branch' => $repo->default_branch,
                    'number' => $r['number'], 'url' => $r['url'], 'head_sha' => $r['head_sha'], 'status' => 'open', 'opened_by' => $by->id,
                    'source' => $this->github instanceof FakeGitHubClient ? 'simulated' : 'github',
                ]));
            } catch (UniqueConstraintViolationException) {
                return $this->active($task, $repo);
            } catch (\Throwable) {
                $orphan = ['task_id' => $task->id, 'number' => $r['number'], 'url' => $r['url']];

                return null;
            }
            Audit::record('pr.open', $pr, 'allowed', ['task_id' => $task->id, 'number' => $r['number']], $by->id);

            return $pr;
        });
        if ($orphan) {
            Audit::record('pr.open_unrecorded', null, 'denied', $orphan + ['error' => 'insert_failed'], $by->id);
            throw new PullRequestRefused('pr_record_failed', 'The pull request was opened on GitHub but could not be recorded: '.$orphan['url'], 500);
        }

        return $pr;
    }

    private function active(Task $task, ProjectRepository $repo): ?PullRequest
    {
        return PullRequest::where('task_id', $task->id)->where('repository_id', $repo->id)->whereIn('status', ['open', 'merge_pending'])->first();
    }

    /** Syncs state and head sha from GitHub under the PR row lock (same lock-then-call order as open and merge). */
    public function refresh(PullRequest $pr): PullRequest
    {
        if ($pr->number === null || in_array($pr->status, ['merged', 'closed'], true)) {
            return $pr;
        }

        return DB::transaction(function () use ($pr) {
            $row = PullRequest::whereKey($pr->id)->lockForUpdate()->firstOrFail();
            if ($row->number === null || in_array($row->status, ['merged', 'closed'], true)) {
                return $row;
            }
            $g = $this->github->getPullRequest($row->repository->full_name, $row->number);
            $status = $g['merged'] ? 'merged' : ($g['state'] === 'closed' ? 'closed' : $row->status);
            $newSha = $g['head_sha'] !== '' ? $g['head_sha'] : $row->head_sha;
            $shaChanged = $newSha !== $row->head_sha;
            $changed = $status !== $row->status || $shaChanged;
            $row->update(['head_sha' => $newSha, 'status' => $status]);
            if ($changed) {
                Audit::record('pr.refresh', $row, 'allowed', ['status' => $status]);
            }
            if ($shaChanged) {
                $this->voidStale($row, (string) $newSha, 'head_changed');
            }
            if (in_array($status, ['merged', 'closed'], true)) {
                $this->autoRejectPending($row, "pull request {$status}");
            }

            return $row;
        });
    }

    /** Git ref names compare case-sensitively; only surrounding space and a refs/heads/ prefix are ignored. */
    public static function normaliseBranch(?string $b): string
    {
        $b = trim((string) $b);

        return str_starts_with($b, 'refs/heads/') ? substr($b, strlen('refs/heads/')) : $b;
    }

    /** The repository default branch is always protected, in addition to the configured protected_branches. */
    public function isProtected(PullRequest $pr): bool
    {
        $repo = $pr->repository;
        $protected = array_map(fn ($b) => self::normaliseBranch(is_string($b) ? $b : ''), (array) ($repo->protected_branches ?? []));
        $protected[] = self::normaliseBranch($repo->default_branch);

        return in_array(self::normaliseBranch($pr->base_branch), array_filter($protected, fn ($b) => $b !== ''), true);
    }

    /**
     * Unprotected base: merges now (all checks in executeMerge). Protected base: returns the single pending pr_merge
     * approval bound to GitHub's current head sha, creating one if needed. Approvals for any other sha are voided.
     * Approvals are single-use: a retry after a failed execution always needs a new CEO decision.
     *
     * @return array{0:'merged'|'approval_required',1:PullRequest|ApprovalRequest}
     */
    public function requestMerge(PullRequest $pr, User $by): array
    {
        if (! $this->isProtected($pr)) {
            // Unprotected: take GitHub's current head and base first, so a push since Open/Refresh does not fail the
            // first merge with head_changed. A retarget onto a protected branch falls through to the approval path.
            $this->syncForDirectMerge($pr, $by);
            $pr = $pr->fresh();
            if (! $this->isProtected($pr)) {
                return ['merged', $this->executeMerge($pr, $by, null)];
            }
        }
        $failure = null;
        $approval = DB::transaction(function () use ($pr, $by, &$failure) {
            $row = PullRequest::whereKey($pr->id)->lockForUpdate()->firstOrFail();
            $task = Task::whereKey($row->task_id)->lockForUpdate()->firstOrFail();
            $this->assertMergeable($row, $task);
            $blocking = $this->findings->blocking($task);
            if ($blocking->isNotEmpty()) {
                throw new ReleaseBlocked("Cannot merge: {$blocking->count()} open critical/high finding(s).", $blocking);
            }
            $g = $this->github->getPullRequest($row->repository->full_name, $row->number);
            $this->assertOpenOnGitHub($g);
            if ($failure = $this->baseChanged($row, $g, $by)) {
                return null;
            }
            $sha = $g['head_sha'];
            if ($sha === '') {
                throw new GitHubError('GitHub did not report a head commit.', 502);
            }
            if ($sha !== $row->head_sha) {
                Audit::record('pr.head_sync', $row, 'allowed', ['from' => $row->head_sha, 'to' => $sha], $by->id);
                $row->update(['head_sha' => $sha]);
            }
            $this->voidStale($row, $sha, 'head_changed');
            $forSha = fn () => ApprovalRequest::where('type', 'pr_merge')->where('payload->pr_id', $row->id)->where('payload->head_sha', $sha);
            $pending = $forSha()->where('status', 'pending')->orderBy('created_at')->first();
            if ($pending) {
                return $pending;
            }
            // Fits varchar(100) for any sha; one key per approval ever created for this PR.
            $n = ApprovalRequest::where('type', 'pr_merge')->where('payload->pr_id', $row->id)->count();
            $a = ApprovalRequest::create([
                'type' => 'pr_merge', 'status' => 'pending', 'subject_id' => $row->task_id,
                'requested_by' => $by->id, 'requested_by_type' => 'user', 'idempotency_key' => "pr-merge:{$row->id}:{$n}",
                'payload' => [
                    'pr_id' => $row->id, 'number' => $row->number, 'url' => $row->url, 'base' => $row->base_branch, 'head_sha' => $sha,
                    'task_id' => $task->id, 'task_title' => $task->title, 'project_key' => $task->project?->key, 'repository' => $row->repository->full_name,
                ],
            ]);
            Audit::record('pr.merge.request', $a, 'allowed', ['pr_id' => $row->id, 'head_sha' => $sha], $by->id);

            return $a;
        });
        if ($failure) {
            throw $failure;
        }

        return ['approval_required', $approval];
    }

    /** Unprotected path only: record GitHub's current base and head sha (voiding approvals they invalidate). */
    private function syncForDirectMerge(PullRequest $pr, User $by): void
    {
        $failure = null;
        DB::transaction(function () use ($pr, $by, &$failure) {
            $row = PullRequest::whereKey($pr->id)->lockForUpdate()->firstOrFail();
            $task = Task::whereKey($row->task_id)->lockForUpdate()->firstOrFail();
            $this->assertMergeable($row, $task);
            $g = $this->github->getPullRequest($row->repository->full_name, $row->number);
            $this->assertOpenOnGitHub($g);
            $base = self::normaliseBranch($g['base'] ?? '');
            if ($base === '') {
                Audit::record('pr.merge', $row, 'denied', ['reason' => 'base_unknown'], $by->id);
                $failure = new PullRequestRefused('base_unknown', 'GitHub did not report the base branch; the merge cannot be checked against branch protection.');

                return;
            }
            if ($base !== self::normaliseBranch($row->base_branch)) {
                Audit::record('pr.base_sync', $row, 'allowed', ['from' => $row->base_branch, 'to' => $base], $by->id);
                $row->update(['base_branch' => $base]);
                $this->voidUsable($row, 'base_changed');
            }
            $sha = $g['head_sha'];
            if ($sha !== '' && $sha !== $row->head_sha) {
                Audit::record('pr.head_sync', $row, 'allowed', ['from' => $row->head_sha, 'to' => $sha], $by->id);
                $row->update(['head_sha' => $sha]);
                $this->voidStale($row, $sha, 'head_changed');
            }
        });
        if ($failure) {
            throw $failure;
        }
    }

    /**
     * The only path that calls GitHub's merge. One transaction holding the PR row lock then the task lock (finding
     * creation takes the same task lock, so the gate cannot change underneath us) across the GitHub calls.
     * Protected base: requires an approved, unvoided pr_merge approval for this PR, decided by a CEO, whose head_sha
     * equals the recorded and GitHub's current head sha. Any failure after an approval was passed voids it (single use).
     * Refusals that must leave a trace are committed first, then thrown.
     */
    public function executeMerge(PullRequest $pr, User $by, ?ApprovalRequest $approval): PullRequest
    {
        $unknown = null;
        try {
            $failure = null;
            $merged = DB::transaction(function () use ($pr, $by, $approval, &$failure, &$unknown) {
                $failure = null;
                $row = PullRequest::whereKey($pr->id)->lockForUpdate()->firstOrFail();
                $task = Task::whereKey($row->task_id)->lockForUpdate()->firstOrFail();
                $this->assertMergeable($row, $task);
                $protected = $this->isProtected($row);
                $appr = $approval ? ApprovalRequest::whereKey($approval->id)->lockForUpdate()->first() : null;
                if ($protected || $approval) {
                    $valid = $appr && $appr->type === 'pr_merge' && $appr->status === 'approved'
                        && ($appr->payload['pr_id'] ?? null) === $row->id && empty($appr->payload['void_reason'])
                        && $appr->decided_by !== null && User::whereKey($appr->decided_by)->value('role') === 'ceo';
                    if (! $valid) {
                        Audit::record('pr.merge', $row, 'denied', ['reason' => 'approval_required', 'approval_id' => $appr?->id], $by->id);
                        $failure = new PullRequestRefused('approval_required', 'Merging into a protected branch needs a CEO-approved merge request for the current commit.', 403);

                        return null;
                    }
                    if (($appr->payload['head_sha'] ?? null) !== $row->head_sha) {
                        $this->void($appr, 'head_changed');
                        Audit::record('pr.merge', $row, 'denied', ['reason' => 'head_changed', 'approved' => $appr->payload['head_sha'] ?? null, 'recorded' => $row->head_sha], $by->id);
                        $failure = new PullRequestRefused('head_changed', 'The approval covers a different commit; the merge needs to be requested and approved again.');

                        return null;
                    }
                    if (self::normaliseBranch($appr->payload['base'] ?? null) !== self::normaliseBranch($row->base_branch)) {
                        $this->void($appr, 'base_changed');
                        Audit::record('pr.merge', $row, 'denied', ['reason' => 'base_changed', 'approved' => $appr->payload['base'] ?? null, 'recorded' => $row->base_branch], $by->id);
                        $failure = new PullRequestRefused('base_changed', 'The approval covers a different base branch; the merge needs to be requested and approved again.');

                        return null;
                    }
                }
                $blocking = $this->findings->blocking($task);
                if ($blocking->isNotEmpty()) {
                    Audit::record('pr.merge', $row, 'denied', ['reason' => 'release_blocked', 'findings' => $blocking->pluck('id')->all()], $by->id);
                    $failure = new ReleaseBlocked("Cannot merge: {$blocking->count()} open critical/high finding(s).", $blocking);

                    return null;
                }
                $repo = $row->repository;
                $g = $this->github->getPullRequest($repo->full_name, $row->number);
                $this->assertOpenOnGitHub($g);
                if ($failure = $this->baseChanged($row, $g, $by)) {
                    return null;
                }
                $current = $g['head_sha'];
                if ($current === '' || $current !== $row->head_sha || ($appr && $appr->payload['head_sha'] !== $current)) {
                    $expected = $row->head_sha;
                    $row->update(['merge_error' => 'head_changed: the branch has new commits since the merge was requested.', 'head_sha' => $current !== '' ? $current : $row->head_sha]);
                    if ($appr) {
                        $this->void($appr, 'head_changed');
                    }
                    $this->voidStale($row, $current, 'head_changed');
                    Audit::record('pr.merge', $row, 'denied', ['reason' => 'head_changed', 'expected' => $expected, 'current' => $current], $by->id);
                    $failure = new PullRequestRefused('head_changed', 'The pull request has new commits; the merge needs to be requested (and approved) again.');

                    return null;
                }
                $row->update(['status' => 'merge_pending']);
                $attempt = ['pr_id' => $row->id, 'number' => $row->number, 'sha' => $current, 'approval_id' => $appr?->id];
                try {
                    $m = $this->github->mergePullRequest($repo->full_name, $row->number, $current);
                    if (! ($m['merged'] ?? false)) {
                        throw new GitHubError('GitHub did not merge the pull request.', 409);
                    }
                } catch (GitHubUnavailable $e) {
                    // GitHub may or may not have merged: roll back to open, record the unknown outcome after rollback.
                    $unknown = $attempt;
                    throw $e;
                } catch (GitHubError $e) {
                    if ($e->isAmbiguous()) {
                        $unknown = $attempt + ['github_status' => $e->statusCode];
                        throw $e;
                    }
                    $row->update(['status' => 'open', 'merge_error' => $e->getMessage()]);
                    Audit::record('pr.merge', $row, 'denied', ['reason' => 'github_error', 'status' => $e->statusCode], $by->id);
                    $failure = $e;

                    return null;
                }
                $row->update(['status' => 'merged', 'merged_by' => $by->id, 'merge_approval_id' => $appr?->id, 'merge_error' => null]);
                Audit::record('pr.merge', $row, 'allowed', ['sha' => $current, 'merge_sha' => $m['sha'] ?? null, 'approval_id' => $appr?->id, 'protected' => $protected], $by->id);
                $this->autoRejectPending($row, 'pull request merged');

                return $row;
            });
            if ($failure) {
                throw $failure;
            }

            return $merged;
        } catch (\Throwable $e) {
            if ($approval) {
                $this->voidIfUnused($approval, $unknown !== null ? 'github_unavailable' : $this->reasonFor($e));
            }
            if ($unknown !== null) {
                // Written after the rollback so it survives; the PR row is back to open.
                $message = 'GitHub did not answer the merge call; it may or may not have merged. Refresh the pull request to confirm the real state.';
                PullRequest::whereKey($pr->id)->where('status', 'open')->update(['merge_error' => 'merge_unknown: '.$message]);
                Audit::record('pr.merge.unknown', $pr, 'denied', $unknown + ['reason' => 'github_unavailable'], $by->id);
                throw new GitHubUnavailable($message, 0, $e);
            }
            throw $e;
        }
    }

    /** Decides a pending pr_merge approval exactly once (audited under the row lock), then executes the merge with it. False => not pending. */
    public function approveMerge(ApprovalRequest $a, User $ceo): bool
    {
        $failure = null;
        $ok = DB::transaction(function () use ($a, $ceo, &$failure) {
            $req = ApprovalRequest::whereKey($a->id)->lockForUpdate()->first();
            if (! $req || $req->type !== 'pr_merge' || $req->status !== 'pending') {
                return false;
            }
            $pr = PullRequest::find($req->payload['pr_id'] ?? null);
            if (! $pr || $pr->status !== 'open') {
                $this->void($req, $pr ? "pull request {$pr->status}" : 'pull request missing');
                $failure = new PullRequestRefused('invalid_state', 'The pull request is no longer open.');

                return true;
            }
            $req->update(['status' => 'approved', 'decided_by' => $ceo->id, 'decided_at' => now()]);
            Audit::approval($req, 'approve', $ceo->id);

            return true;
        });
        if ($failure) {
            throw $failure;
        }
        if ($ok) {
            $fresh = $a->fresh();
            $this->executeMerge(PullRequest::findOrFail($fresh->payload['pr_id']), $ceo, $fresh);
        }

        return $ok;
    }

    public function rejectMerge(ApprovalRequest $a, User $ceo): bool
    {
        return DB::transaction(function () use ($a, $ceo) {
            $req = ApprovalRequest::whereKey($a->id)->lockForUpdate()->first();
            if (! $req || $req->type !== 'pr_merge' || $req->status !== 'pending') {
                return false;
            }
            $req->update(['status' => 'rejected', 'decided_by' => $ceo->id, 'decided_at' => now()]);
            Audit::approval($req, 'reject', $ceo->id);

            return true;
        });
    }

    private function assertMergeable(PullRequest $row, Task $task): void
    {
        if ($row->status !== 'open' || $row->number === null) {
            throw new PullRequestRefused('invalid_state', "Pull request is {$row->status}; only an open pull request can be merged.");
        }
        if (! in_array($task->status, ['awaiting_approval', 'done'], true)) {
            throw new PullRequestRefused('invalid_state', "Task is {$task->status}; merging needs it awaiting approval or done.");
        }
    }

    private function assertOpenOnGitHub(array $g): void
    {
        if (($g['merged'] ?? false) || ($g['state'] ?? '') !== 'open') {
            throw new PullRequestRefused('invalid_state', 'GitHub reports the pull request is no longer open; refresh it.');
        }
    }

    /** GitHub's base differs from the recorded one: record the new base, void every usable approval, refuse. */
    private function baseChanged(PullRequest $row, array $g, User $by): ?PullRequestRefused
    {
        $base = self::normaliseBranch($g['base'] ?? '');
        if ($base === '') {
            Audit::record('pr.merge', $row, 'denied', ['reason' => 'base_unknown'], $by->id);

            return new PullRequestRefused('base_unknown', 'GitHub did not report the base branch; the merge cannot be checked against branch protection.');
        }
        if ($base === self::normaliseBranch($row->base_branch)) {
            return null;
        }
        $from = $row->base_branch;
        $row->update(['base_branch' => $base, 'merge_error' => 'base_changed: the pull request now targets a different branch.']);
        $this->voidUsable($row, 'base_changed');
        Audit::record('pr.merge', $row, 'denied', ['reason' => 'base_changed', 'from' => $from, 'to' => $base], $by->id);

        return new PullRequestRefused('base_changed', 'The pull request now targets a different base branch; request the merge again.');
    }

    private function reasonFor(\Throwable $e): string
    {
        return match (true) {
            $e instanceof PullRequestRefused => $e->errorCode,
            $e instanceof ReleaseBlocked => 'release_blocked',
            $e instanceof GitHubError => 'github_error',
            $e instanceof GitHubUnavailable => 'github_unavailable',
            default => 'merge_failed',
        };
    }

    /** Single use: an approved approval that did not produce a merge is voided. Pending ones are left alone. */
    private function voidIfUnused(ApprovalRequest $approval, string $reason): void
    {
        DB::transaction(function () use ($approval, $reason) {
            $a = ApprovalRequest::whereKey($approval->id)->lockForUpdate()->first();
            if (! $a || $a->type !== 'pr_merge' || $a->status !== 'approved' || ! empty($a->payload['void_reason'])) {
                return;
            }
            if (PullRequest::where('merge_approval_id', $a->id)->where('status', 'merged')->exists()) {
                return;
            }
            $this->void($a, $reason);
        });
    }

    /** Marks an approval permanently unusable (an approval of old code never covers new code). */
    private function void(ApprovalRequest $a, string $reason): void
    {
        $a->update(['status' => 'rejected', 'decided_at' => now(), 'payload' => array_merge($a->payload ?? [], ['void_reason' => $reason])]);
        Audit::record('pr.merge_approval.void', $a, 'allowed', ['pr_id' => $a->payload['pr_id'] ?? null, 'reason' => $reason]);
    }

    /** @return \Illuminate\Support\Collection<int,ApprovalRequest> pending or approved-but-unused, not voided, pr_merge approvals for this PR */
    private function usable(PullRequest $pr): \Illuminate\Support\Collection
    {
        return ApprovalRequest::where('type', 'pr_merge')->whereIn('status', ['pending', 'approved'])->where('payload->pr_id', $pr->id)
            ->lockForUpdate()->get()->filter(fn ($a) => empty($a->payload['void_reason']) && $pr->merge_approval_id !== $a->id)->values();
    }

    /** Voids usable approvals for this PR bound to a different head sha. */
    private function voidStale(PullRequest $pr, string $sha, string $reason): void
    {
        $this->usable($pr)->filter(fn ($a) => ($a->payload['head_sha'] ?? null) !== $sha)->each(fn ($a) => $this->void($a, $reason));
    }

    private function voidUsable(PullRequest $pr, string $reason): void
    {
        $this->usable($pr)->each(fn ($a) => $this->void($a, $reason));
    }

    private function autoRejectPending(PullRequest $pr, string $reason): void
    {
        $pending = ApprovalRequest::where('type', 'pr_merge')->where('status', 'pending')->where('payload->pr_id', $pr->id)->get();
        foreach ($pending as $a) {
            if (ApprovalRequest::where('id', $a->id)->where('status', 'pending')->update(['status' => 'rejected', 'decided_at' => now(), 'decided_by' => null])) {
                Audit::record('pr.merge_approval.auto_reject', $a, 'allowed', ['pr_id' => $pr->id, 'reason' => $reason]);
            }
        }
    }
}
