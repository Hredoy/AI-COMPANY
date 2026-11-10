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

    public function refresh(PullRequest $pr): PullRequest
    {
        if ($pr->number === null || in_array($pr->status, ['merged', 'closed'], true)) {
            return $pr;
        }
        $g = $this->github->getPullRequest($pr->repository->full_name, $pr->number);
        $status = $g['merged'] ? 'merged' : ($g['state'] === 'closed' ? 'closed' : $pr->status);
        $newSha = $g['head_sha'] !== '' ? $g['head_sha'] : $pr->head_sha;
        $changed = $status !== $pr->status || $newSha !== $pr->head_sha;
        $pr->head_sha = $newSha;
        $pr->status = $status;
        $pr->save();
        if ($changed) {
            Audit::record('pr.refresh', $pr, 'allowed', ['status' => $status]);
        }
        if (in_array($status, ['merged', 'closed'], true)) {
            $this->autoRejectPending($pr, "pull request {$status}");
        }

        return $pr;
    }

    public function isProtected(PullRequest $pr): bool
    {
        return in_array($pr->base_branch, (array) ($pr->repository->protected_branches ?? []), true);
    }

    /**
     * Unprotected base: merges now (gate re-checked in executeMerge). Protected base: returns the single pending
     * pr_merge approval bound to GitHub's current head sha; an earlier approval for a different sha is voided.
     * An already-approved, unused approval for the current sha is executed (retry after a failed execution).
     *
     * @return array{0:'merged'|'approval_required',1:PullRequest|ApprovalRequest}
     */
    public function requestMerge(PullRequest $pr, User $by): array
    {
        if (! $this->isProtected($pr)) {
            return ['merged', $this->executeMerge($pr, $by, null)];
        }
        $approved = null;
        $failure = null;
        $approval = DB::transaction(function () use ($pr, $by, &$approved, &$failure) {
            $row = PullRequest::whereKey($pr->id)->lockForUpdate()->firstOrFail();
            $task = Task::whereKey($row->task_id)->lockForUpdate()->firstOrFail();
            $this->assertMergeable($row);
            $blocking = $this->findings->blocking($task);
            if ($blocking->isNotEmpty()) {
                throw new ReleaseBlocked("Cannot merge: {$blocking->count()} open critical/high finding(s).", $blocking);
            }
            $g = $this->github->getPullRequest($row->repository->full_name, $row->number);
            $this->assertOpenOnGitHub($g);
            $sha = $g['head_sha'];
            if ($sha !== $row->head_sha) {
                Audit::record('pr.head_sync', $row, 'allowed', ['from' => $row->head_sha, 'to' => $sha], $by->id);
                $row->update(['head_sha' => $sha]);
            }
            $this->voidStale($row, $sha, 'head_changed');
            $key = "pr-merge:{$row->id}:{$sha}";
            $existing = ApprovalRequest::where('idempotency_key', $key)->first();
            if ($existing) {
                if ($existing->status === 'approved' && empty($existing->payload['void_reason'])) {
                    $approved = $existing;

                    return $existing;
                }
                if ($existing->status !== 'pending') {
                    $failure = new PullRequestRefused('merge_rejected', 'A merge of this exact commit was already rejected; push new commits to request again.');

                    return null;
                }

                return $existing;
            }
            $task = $row->task;
            $a = ApprovalRequest::create([
                'type' => 'pr_merge', 'status' => 'pending', 'subject_id' => $row->task_id,
                'requested_by' => $by->id, 'requested_by_type' => 'user', 'idempotency_key' => $key,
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
        if ($approved) {
            return ['merged', $this->executeMerge($pr, $by, $approved)];
        }

        return ['approval_required', $approval];
    }

    /**
     * The only path that calls GitHub's merge. One transaction holding the PR row lock then the task lock (finding
     * creation takes the same task lock, so the gate cannot change underneath us) across the GitHub calls.
     * Protected base: requires an approved pr_merge approval for this PR whose head_sha equals the recorded and
     * GitHub's current head sha. Refusals that must leave a trace are committed first, then thrown.
     */
    public function executeMerge(PullRequest $pr, User $by, ?ApprovalRequest $approval): PullRequest
    {
        $failure = null;
        $merged = DB::transaction(function () use ($pr, $by, $approval, &$failure) {
            $row = PullRequest::whereKey($pr->id)->lockForUpdate()->firstOrFail();
            $task = Task::whereKey($row->task_id)->lockForUpdate()->firstOrFail();
            $this->assertMergeable($row);
            $protected = $this->isProtected($row);
            $appr = $approval ? ApprovalRequest::whereKey($approval->id)->lockForUpdate()->first() : null;
            if ($protected || $approval) {
                $valid = $appr && $appr->type === 'pr_merge' && $appr->status === 'approved'
                    && ($appr->payload['pr_id'] ?? null) === $row->id && empty($appr->payload['void_reason'])
                    && is_string($appr->payload['head_sha'] ?? null) && $appr->payload['head_sha'] === $row->head_sha;
                if (! $valid) {
                    Audit::record('pr.merge', $row, 'denied', ['reason' => 'approval_required', 'approval_id' => $appr?->id], $by->id);
                    $failure = new PullRequestRefused('approval_required', 'Merging into a protected branch needs an approved merge request for the current commit.', 403);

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
            try {
                $m = $this->github->mergePullRequest($repo->full_name, $row->number, $current);
                if (! ($m['merged'] ?? false)) {
                    throw new GitHubError('GitHub did not merge the pull request.', 409);
                }
            } catch (GitHubError $e) {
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
    }

    /** Decides a pending pr_merge approval exactly once, then executes the merge with it. False => not pending. */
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

            return true;
        });
        if ($failure) {
            throw $failure;
        }
        if ($ok) {
            $this->executeMerge(PullRequest::findOrFail($a->fresh()->payload['pr_id']), $ceo, $a->fresh());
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

            return true;
        });
    }

    private function assertMergeable(PullRequest $row): void
    {
        if ($row->status !== 'open' || $row->number === null) {
            throw new PullRequestRefused('invalid_state', "Pull request is {$row->status}; only an open pull request can be merged.");
        }
    }

    private function assertOpenOnGitHub(array $g): void
    {
        if (($g['merged'] ?? false) || ($g['state'] ?? '') !== 'open') {
            throw new PullRequestRefused('invalid_state', 'GitHub reports the pull request is no longer open; refresh it.');
        }
    }

    /** Marks an approval permanently unusable (an approval of old code never covers new code). */
    private function void(ApprovalRequest $a, string $reason): void
    {
        $a->update(['status' => 'rejected', 'decided_at' => now(), 'payload' => array_merge($a->payload ?? [], ['void_reason' => $reason])]);
        Audit::record('pr.merge_approval.void', $a, 'allowed', ['pr_id' => $a->payload['pr_id'] ?? null, 'reason' => $reason]);
    }

    /** Voids pending approvals for this PR bound to a different head sha. */
    private function voidStale(PullRequest $pr, string $sha, string $reason): void
    {
        ApprovalRequest::where('type', 'pr_merge')->where('status', 'pending')->where('payload->pr_id', $pr->id)->lockForUpdate()->get()
            ->filter(fn ($a) => ($a->payload['head_sha'] ?? null) !== $sha)
            ->each(fn ($a) => $this->void($a, $reason));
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
