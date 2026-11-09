<?php

namespace App\Services;

use App\Models\AgentSession;
use App\Models\Employee;
use App\Models\Task;
use App\Services\Memory\OutcomeWriter;

/**
 * Keeps a task's status in step with the real session that works on it. The session is the truth about work;
 * the task never gets ahead of it. Finished work is "in_review", never "done", and a failure returns the task to
 * "assigned" with the reason so a person (or auto-assign) can decide what happens next.
 */
class TaskSessionSync
{
    public function __construct(private TaskService $tasks)
    {
    }

    public function onTransition(AgentSession $s, string $to, ?string $reason): void
    {
        if (! $s->task_id || ! ($task = Task::find($s->task_id))) {
            return;
        }
        $actor = TaskActor::agent((string) Employee::whereKey($s->employee_id)->value('employee_id'));
        $meta = ['session' => $s->id];

        try {
            switch ($to) {
                case 'running':
                    if (in_array($task->status, ['assigned', 'blocked'], true)) {
                        $this->tasks->move($task, 'running', $actor, $meta);
                    }
                    break;
                case 'blocked':
                    if ($task->status === 'running') {
                        $this->tasks->move($task, 'blocked', $actor, $meta + ['reason' => $reason]);
                    }
                    break;
                case 'completed':
                    if ($task->status === 'blocked') {
                        $task = $this->tasks->move($task, 'running', $actor, $meta);
                    }
                    if ($task->status === 'running') {
                        $this->tasks->move($task, 'in_review', $actor, $meta);
                    }
                    break;
                case 'failed':
                case 'stopped':
                    $why = $reason ?? $to;
                    if (in_array($task->status, ['running', 'blocked'], true)) {
                        $this->tasks->move($task, 'assigned', $actor, $meta + ['reason' => $why], 'session_failed', null, null, ['last_failure' => $why]);
                    } elseif ($task->status === 'assigned') {
                        Task::whereKey($task->id)->update(['last_failure' => $why]);
                        $this->tasks->event($task, 'session_failed', 'assigned', 'assigned', $actor, $meta + ['reason' => $why]);
                    }
                    break;
            }
        } catch (InvalidTaskTransition) {
            // The task was changed by a person meanwhile (e.g. cancelled). The session transition stands; the task is left as it is.
        }

        $this->remember($s, $to, $reason);
    }

    /** Best-effort memory capture; never changes the transition outcome. */
    private function remember(AgentSession $s, string $to, ?string $reason): void
    {
        try {
            $task = Task::find($s->task_id);
            if (! $task) {
                return;
            }
            if ($to === 'completed' && $task->status === 'in_review') {
                app(OutcomeWriter::class)->finished($task, $s);
            } elseif ($to === 'failed' || $to === 'stopped') {
                app(OutcomeWriter::class)->failed($task, $s, $reason ?? $to);
            }
        } catch (\Throwable $e) {
            try {
                report($e);
            } catch (\Throwable) {
            }
        }
    }
}
