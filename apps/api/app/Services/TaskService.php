<?php

namespace App\Services;

use App\Models\Project;
use App\Models\Task;
use App\Models\User;
use App\Services\Plane\PlaneNotifier;
use Illuminate\Support\Facades\DB;

class TaskService
{
    public function __construct(private PlaneNotifier $plane)
    {
    }

    /** @param User|null $by null = the system (e.g. a Plane webhook) */
    public function create(Project $project, array $data, ?User $by, string $origin = 'api', array $extra = []): Task
    {
        return DB::transaction(function () use ($project, $data, $by, $origin, $extra) {
            $task = Task::create(array_merge([
                'project_id' => $project->id, 'origin' => $origin, 'title' => $data['title'], 'description' => $data['description'] ?? null,
                'task_class' => $data['task_class'] ?? 'coding', 'priority' => $data['priority'] ?? 3, 'status' => 'created',
                'fingerprint' => sha1($project->id.'|'.$data['title'].'|'.($data['description'] ?? '')),
            ], $extra));
            $this->event($task, 'created', null, 'created', $by ? TaskActor::user($by->role, $by->id) : TaskActor::system());
            Audit::record('task.create', $task, 'allowed', ['project' => $project->key, 'origin' => $origin], $by?->id);

            return $task;
        });
    }

    /** @throws InvalidTaskTransition */
    public function plan(Task $task, string $plan, User $by): Task
    {
        return $this->move($task, 'planned', TaskActor::user($by->role, $by->id), ['plan' => $plan], 'planned', 'task.plan', $by->id);
    }

    /** @throws InvalidTaskTransition */
    public function cancel(Task $task, ?string $reason, User $by): Task
    {
        return $this->move($task, 'cancelled', TaskActor::user($by->role, $by->id), ['reason' => $reason], 'cancelled', 'task.cancel', $by->id);
    }

    /**
     * The only place a task status changes. Locks the row, checks the graph and the actor, writes a task event.
     *
     * @param  array<string,mixed>  $meta  stored on the event; the `plan` key is also saved on the task
     *
     * @throws InvalidTaskTransition
     */
    public function move(Task $task, string $to, TaskActor $actor, array $meta = [], ?string $eventType = null, ?string $auditAction = null, ?string $auditActor = null, array $fields = []): Task
    {
        $moved = DB::transaction(function () use ($task, $to, $actor, $meta, $eventType, $auditAction, $auditActor, $fields) {
            $t = Task::whereKey($task->id)->lockForUpdate()->firstOrFail();
            $from = $t->status;
            if (! TaskStateMachine::allows($from, $to, $actor)) {
                throw new InvalidTaskTransition("Cannot go from $from to $to.");
            }
            if (in_array($from, ['qa', 'security_review', 'awaiting_approval'], true) && ! in_array($to, ['running', 'cancelled'], true)) {
                $blocking = app(FindingService::class)->blocking($t);
                if ($blocking->isNotEmpty()) {
                    throw new ReleaseBlocked("Cannot go from $from to $to: {$blocking->count()} open critical/high finding(s).", $blocking);
                }
            }
            $t->status = $to;
            if (isset($meta['plan'])) {
                $t->plan = $meta['plan'];
            }
            foreach ($fields as $k => $v) {
                $t->{$k} = $v;
            }
            $t->save();
            $this->event($t, $eventType ?? $to, $from, $to, $actor, array_diff_key($meta, ['plan' => 1]));
            if ($auditAction) {
                Audit::record($auditAction, $t, 'allowed', array_filter(['from' => $from, 'to' => $to, 'reason' => $meta['reason'] ?? null]), $auditActor);
            }

            return $t;
        });
        $this->plane->statusChanged($moved); // best effort; never throws

        return $moved;
    }

    public function event(Task $task, string $type, ?string $from, ?string $to, TaskActor $actor, array $meta = []): void
    {
        DB::table('task_events')->insert([
            'task_id' => $task->id, 'type' => $type, 'from_status' => $from, 'to_status' => $to,
            'actor_type' => $actor->type, 'actor_id' => $actor->id, 'meta' => $meta ? json_encode($meta) : null,
        ]);
    }
}
