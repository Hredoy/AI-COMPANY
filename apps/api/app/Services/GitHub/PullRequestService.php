<?php

namespace App\Services\GitHub;

use App\Models\AgentSession;
use App\Models\ApprovalRequest;
use App\Models\ProjectRepository;
use App\Models\PullRequest;
use App\Models\Task;
use App\Models\User;
use App\Services\Audit;

class PullRequestService
{
    public function __construct(private GitHubClient $github)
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
        $existing = PullRequest::where('task_id', $task->id)->where('repository_id', $repo->id)->whereIn('status', ['open', 'merge_pending'])->first();
        if ($existing) {
            return $existing;
        }
        $branch = AgentSession::where('task_id', $task->id)->orderByDesc('created_at')->value('branch');
        if (! $branch) {
            throw new PullRequestRefused('no_branch', 'No agent session branch exists for this task.');
        }
        $r = $this->github->openPullRequest($repo->full_name, $branch, $repo->default_branch, $task->title, (string) $task->description);
        $pr = PullRequest::create([
            'task_id' => $task->id, 'repository_id' => $repo->id, 'branch' => $branch, 'base_branch' => $repo->default_branch,
            'number' => $r['number'], 'url' => $r['url'], 'head_sha' => $r['head_sha'], 'status' => 'open', 'opened_by' => $by->id,
            'source' => $this->github instanceof FakeGitHubClient ? 'simulated' : 'github',
        ]);
        Audit::record('pr.open', $pr, 'allowed', ['task_id' => $task->id, 'number' => $r['number']], $by->id);

        return $pr;
    }

    public function refresh(PullRequest $pr): PullRequest
    {
        if ($pr->number === null) {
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
            $pending = ApprovalRequest::where('type', 'pr_merge')->where('status', 'pending')->where('payload->pr_id', $pr->id)->get();
            foreach ($pending as $a) {
                if (ApprovalRequest::where('id', $a->id)->where('status', 'pending')->update(['status' => 'rejected', 'decided_at' => now(), 'decided_by' => null])) {
                    Audit::record('pr.merge_approval.auto_reject', $a, 'allowed', ['pr_id' => $pr->id, 'reason' => "pull request {$status}"]);
                }
            }
        }

        return $pr;
    }
}
