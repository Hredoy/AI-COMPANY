<?php

namespace App\Services;

use App\Models\Employee;
use App\Models\ProjectMember;
use App\Models\Task;
use App\Models\TaskAssignment;
use App\Models\User;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Support\Facades\DB;

/**
 * Assignment precedence: explicit CEO > explicit manager/admin > automatic. A lower source never replaces a higher one.
 * Assigning never publishes an office event: only a real session may claim an employee is working.
 */
class AssignmentService
{
    private const RANK = ['auto' => 1, 'manager' => 2, 'ceo' => 3];

    private const SENIORITY = ['lead' => 0, 'senior' => 1, 'mid' => 2, 'junior' => 3];

    private const OPEN = ['assigned', 'running', 'blocked', 'in_review'];

    public function __construct(private TaskService $tasks)
    {
    }

    /**
     * @throws \InvalidArgumentException employee not active
     * @throws AuthorizationException employee is not a project member
     * @throws PrecedenceConflict
     * @throws InvalidTaskTransition
     */
    public function assign(Task $task, Employee $employee, User $by, string $source, ?string $reason = null): Task
    {
        if ($employee->status !== 'active') {
            throw new \InvalidArgumentException('Employee is not active.');
        }
        if (! ProjectAccess::check($employee, $task->project()->firstOrFail())) {
            throw new AuthorizationException();
        }
        $actor = TaskActor::user($by->role, $by->id);

        return DB::transaction(function () use ($task, $employee, $by, $source, $reason, $actor) {
            $t = Task::whereKey($task->id)->lockForUpdate()->firstOrFail();
            if (! in_array($t->status, ['created', 'planned', 'assigned'], true)) {
                throw new InvalidTaskTransition("Cannot assign a {$t->status} task.");
            }
            if ($t->assignee_employee_id && $t->assignment_source && self::RANK[$t->assignment_source] > self::RANK[$source]) {
                throw new PrecedenceConflict("The task was assigned by {$t->assignment_source}; an assignment by {$source} cannot replace it.");
            }
            $previous = $t->status === 'assigned' ? $t->assignee_employee_id : null;
            $no = (int) $t->assignment_no + 1;
            $fields = ['assignee_employee_id' => $employee->id, 'assignment_source' => $source, 'assignment_no' => $no, 'last_failure' => null];

            if ($t->status === 'created') {
                $t = $this->tasks->move($t, 'planned', $actor, ['plan' => $t->description ?: $t->title, 'implicit' => true]);
            }
            if ($t->status === 'planned') {
                $t = $this->tasks->move($t, 'assigned', $actor, ['employee' => $employee->employee_id, 'source' => $source, 'reason' => $reason], 'assigned', null, null, $fields);
            } else { // reassignment of an already assigned task
                foreach ($fields as $k => $v) {
                    $t->{$k} = $v;
                }
                $t->save();
                $this->tasks->event($t, 'reassigned', 'assigned', 'assigned', $actor, ['employee' => $employee->employee_id, 'source' => $source, 'reason' => $reason]);
            }

            if ($previous || TaskAssignment::where('task_id', $t->id)->whereNull('released_at')->exists()) {
                TaskAssignment::where('task_id', $t->id)->whereNull('released_at')->update(['released_at' => now()]);
            }
            TaskAssignment::create(['task_id' => $t->id, 'no' => $no, 'employee_id' => $employee->id, 'source' => $source, 'assigned_by' => $by->id, 'reason' => $reason]);
            Audit::record('task.assign', $t, 'allowed', ['employee' => $employee->employee_id, 'source' => $source, 'no' => $no], $by->id);

            return $t;
        });
    }

    /**
     * Rules-based and explainable: department for the task class, project members only, fewest open tasks,
     * then seniority, then employee id. The previous assignee of a failed attempt is skipped when others exist.
     *
     * @throws NoCandidate
     */
    public function autoAssign(Task $task, User $by): Task
    {
        $dept = $task->task_class === 'qa' ? 'qa' : 'engineering';
        $candidates = Employee::query()->where('status', 'active')
            ->whereHas('department', fn ($q) => $q->where('key', $dept))
            ->whereIn('id', ProjectMember::where('project_id', $task->project_id)->select('employee_id'))
            ->get();
        if ($candidates->isEmpty()) {
            throw new NoCandidate("No active {$dept} project member is available for this task.");
        }
        if ($task->last_failure && $task->assignee_employee_id && $candidates->count() > 1) {
            $candidates = $candidates->reject(fn (Employee $e) => $e->id === $task->assignee_employee_id)->values();
        }
        $open = Task::query()->whereIn('status', self::OPEN)->whereIn('assignee_employee_id', $candidates->pluck('id'))
            ->where('id', '<>', $task->id)->selectRaw('assignee_employee_id, count(*) as c')->groupBy('assignee_employee_id')
            ->pluck('c', 'assignee_employee_id');
        $ranked = $candidates->sortBy(fn (Employee $e) => sprintf('%05d-%d-%s', $open[$e->id] ?? 0, self::SENIORITY[$e->seniority] ?? 9, $e->employee_id))->values();
        $pick = $ranked->first();
        $count = (int) ($open[$pick->id] ?? 0);
        $reason = "Auto: {$pick->employee_id} has {$count} open tasks among {$candidates->count()} candidates in {$dept} ({$pick->seniority}).";

        return $this->assign($task, $pick, $by, 'auto', $reason);
    }
}
