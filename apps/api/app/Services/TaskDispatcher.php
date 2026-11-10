<?php

namespace App\Services;

use App\Models\ProjectRepository;
use App\Models\Task;
use App\Models\User;
use App\Services\Memory\MemoryPrompt;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;

/** Sends an assigned task to the worker-manager. Dispatching never marks the task running: only a real session does. */
class TaskDispatcher
{
    public function __construct(private TaskService $tasks)
    {
    }

    /**
     * @return array{job_id: string, duplicate: bool, idempotency_key: string}
     *
     * @throws \InvalidArgumentException wrong repository or inactive assignee (422)
     * @throws InvalidTaskTransition task is not assigned (409)
     * @throws DispatchFailed worker-manager unreachable or refused
     */
    public function dispatch(Task $task, ProjectRepository $repo, User $by): array
    {
        $task->loadMissing(['project', 'assignee']);
        if ($repo->project_id !== $task->project_id) {
            throw new \InvalidArgumentException('That repository does not belong to the task\'s project.');
        }
        if ($task->status !== 'assigned') {
            throw new InvalidTaskTransition("Only assigned tasks can be dispatched (status: {$task->status}).");
        }
        if (! $task->assignee || $task->assignee->status !== 'active') {
            throw new \InvalidArgumentException('The assignee is not an active employee.');
        }
        if (! $repo->local_path) {
            throw new \InvalidArgumentException('That repository has no local checkout path configured (local_path).');
        }
        $key = (string) config('agents.internal_key');
        $url = rtrim((string) config('agents.worker_manager_url'), '/');
        if ($key === '' || $url === '') {
            throw new DispatchFailed('The worker-manager connection is not configured.');
        }

        $attached = app(AttachmentPrompt::class)->forTask($task); // throws DispatchFailed (422) if a file is missing or too much is attached
        $idem = "task-{$task->id}-a{$task->assignment_no}";
        $body = [
            'employee_id' => $task->assignee->employee_id,
            'repository_id' => $repo->id,
            'task_id' => $task->id,
            'task_ref' => Str::limit(preg_replace('/[\x00-\x1f]+/', ' ', "{$task->project->key}: {$task->title}"), 117),
            'prompt' => $this->prompt($task, $attached['section'] ?? ''),
            'class' => $task->task_class,
            'idempotency_key' => $idem,
            'retry_safe' => $task->task_class === 'qa',
            // Everything the worker needs to place the job, so it never has to call this API back while we wait for its answer.
            'repo' => [
                'local_path' => $repo->local_path, 'default_branch' => $repo->default_branch, 'project_key' => $task->project->key,
                'project_priority' => (int) $task->project->priority, 'project_deadline' => $task->project->deadline?->format('Y-m-d'),
                'project_status' => $task->project->status,
            ],
        ];

        if ($attached) {
            $body['attachments'] = $attached['files'];
        }

        try {
            $res = Http::withHeaders(['X-Internal-Key' => $key])->acceptJson()->timeout(10)->post("$url/jobs", $body);
        } catch (ConnectionException $e) {
            throw new DispatchFailed('The worker-manager is not reachable.');
        }
        if ($res->status() === 422) {
            throw new DispatchFailed((string) ($res->json('message') ?: 'The worker-manager refused the job.'), 422, 'validation_failed');
        }
        if (! $res->successful()) {
            throw new DispatchFailed("The worker-manager answered HTTP {$res->status()}.");
        }

        $jobId = (string) ($res->json('job_id') ?? $idem);
        $duplicate = (bool) $res->json('duplicate');
        $this->tasks->event($task, 'dispatched', 'assigned', 'assigned', TaskActor::user($by->role, $by->id), ['job_id' => $jobId, 'duplicate' => $duplicate, 'repository' => $repo->full_name]);
        Audit::record('task.dispatch', $task, 'allowed', ['job' => $jobId, 'duplicate' => $duplicate], $by->id);

        return ['job_id' => $jobId, 'duplicate' => $duplicate, 'idempotency_key' => $idem];
    }

    private function prompt(Task $task, string $attachments = ''): string
    {
        $parts = ["Task: {$task->title}"];
        if ($task->description) {
            $parts[] = "Description:\n{$task->description}";
        }
        if ($task->plan && $task->plan !== $task->description) {
            $parts[] = "Plan:\n{$task->plan}";
        }
        $parts[] = 'Work only inside this worktree. Commit your changes on the current branch. Do not push, merge or delete branches. Report anything that blocks you.';
        if ($attachments !== '') {
            $parts[] = $attachments;
        }
        $notes = $this->notes($task);
        if ($notes !== '') {
            $parts[] = $notes;
        }
        $parts[] = 'If you learned something worth keeping, end your final message with a fenced `lesson` block (title: …, optional scope: project|org, then the body).';

        return implode("\n\n", $parts);
    }

    /** Vault notes for this task; any failure just means no notes. */
    private function notes(Task $task): string
    {
        try {
            return app(MemoryPrompt::class)->section($task->assignee, $task->project, trim("{$task->title} {$task->description}"), 'task', $task->id);
        } catch (\Throwable $e) {
            report($e);

            return '';
        }
    }
}
