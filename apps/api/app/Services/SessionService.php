<?php

namespace App\Services;

use App\Models\AgentSession;
use App\Models\Employee;
use App\Models\Project;
use App\Models\ProjectRepository;
use App\Models\WorktreeLock;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class SessionService
{
    public function __construct(private WorktreeLocks $locks, private BudgetService $budget, private EventPublisher $events, private TaskSessionSync $taskSync)
    {
    }

    /**
     * @return array{0: AgentSession, 1: bool} the session and whether it already existed (idempotent replay)
     *
     * @throws \InvalidArgumentException unknown/inactive employee or unknown repository (422)
     * @throws AuthorizationException not a project member (403)
     * @throws BudgetBlocked budget exhausted (409)
     * @throws WorktreeBusy path locked (409)
     */
    public function start(array $spec): array
    {
        if ($existing = AgentSession::where('idempotency_key', $spec['idempotency_key'])->first()) {
            return [$existing, true];
        }
        $employee = Employee::where('employee_id', $spec['employee_id'])->first();
        if (! $employee || $employee->status !== 'active') {
            throw new \InvalidArgumentException('Employee is unknown or not active.');
        }
        $repo = ProjectRepository::find($spec['repository_id']);
        if (! $repo) {
            throw new \InvalidArgumentException('Unknown repository.');
        }
        $project = Project::findOrFail($repo->project_id);
        if (! empty($spec['task_id'])) {
            $task = \App\Models\Task::find($spec['task_id']);
            if (! $task || $task->project_id !== $project->id) {
                throw new \InvalidArgumentException('Unknown task for this project.');
            }
            if ($task->assignee_employee_id !== $employee->id) {
                throw new \InvalidArgumentException('That task is not assigned to this employee.');
            }
        }
        if (! ProjectAccess::check($employee, $project)) {
            throw new AuthorizationException();
        }
        if (! $this->budget->canStart($project)) {
            Audit::record('session.start.refused', $project, 'denied', ['reason' => 'budget', 'employee' => $employee->employee_id]);
            throw new BudgetBlocked('Project budget is exhausted.');
        }

        $id = (string) Str::uuid();
        try {
            $session = DB::transaction(function () use ($spec, $employee, $repo, $project, $id) {
                $lock = $this->locks->acquire($repo, $spec['worktree_path'], $employee, $id);
                $s = AgentSession::create([
                    'id' => $id, 'employee_id' => $employee->id, 'project_id' => $project->id, 'repository_id' => $repo->id,
                    'worktree_lock_id' => $lock->id, 'task_ref' => $spec['task_ref'], 'idempotency_key' => $spec['idempotency_key'],
                    'worktree_path' => $spec['worktree_path'], 'branch' => $spec['branch'], 'status' => 'starting',
                    'budget_cap_cents' => $spec['budget_cap_cents'] ?? null, 'task_id' => $spec['task_id'] ?? null,
                ]);
                Audit::record('session.start', $s, 'allowed', ['employee' => $employee->employee_id, 'task_ref' => $spec['task_ref']]);

                return $s;
            });
        } catch (UniqueConstraintViolationException) {
            // A concurrent request with the same idempotency key won the race.
            return [AgentSession::where('idempotency_key', $spec['idempotency_key'])->firstOrFail(), true];
        }

        return [$session, false];
    }

    /**
     * The database is the truth and the transition is already committed. If the event bus is down the office
     * lags (and heals on the next accepted event) but the worker must not be told its accepted work failed.
     */
    private function emit(string $type, string $employeeCode, array $data): void
    {
        try {
            $this->events->publish($type, $employeeCode, $data, 'worker-manager');
        } catch (\Throwable $e) {
            report($e);
        }
    }

    /** @throws InvalidTransition when the session is not running/waiting/blocked */
    public function heartbeat(string $id): AgentSession
    {
        $s = DB::transaction(function () use ($id) {
            $s = AgentSession::whereKey($id)->lockForUpdate()->firstOrFail();
            if (! in_array($s->status, ['running', 'waiting', 'blocked'], true)) {
                throw new InvalidTransition("Session is {$s->status}; heartbeat refused.");
            }
            $s->last_heartbeat_at = now();
            $s->lease_expires_at = now()->addSeconds((int) config('agents.lease_seconds'));
            $s->save();

            return $s;
        });
        $this->emit('employee.session.heartbeat', Employee::find($s->employee_id)->employee_id,
            ['task_ref' => $s->task_ref, 'session_id' => $s->id]);

        return $s;
    }

    /** @return bool can_continue */
    public function recordCost(string $id, int $cents, string $key): bool
    {
        $s = AgentSession::findOrFail($id);
        $project = Project::findOrFail($s->project_id);
        if ($this->budget->record($project, $cents, "session:{$s->id}:{$key}")) {
            AgentSession::whereKey($s->id)->increment('cost_cents', $cents);
            $s->refresh();
        }
        $underCap = $s->budget_cap_cents === null || $s->cost_cents < $s->budget_cap_cents;

        return $underCap && $this->budget->canStart($project);
    }

    /** @return string[] ids of sessions interrupted */
    public function expireLeases(): array
    {
        $ids = AgentSession::whereIn('status', ['running', 'waiting', 'blocked'])
            ->where('lease_expires_at', '<', now())->orderBy('lease_expires_at')->pluck('id')->all();
        $expired = [];
        foreach ($ids as $id) {
            try {
                $this->transition($id, 'interrupted', 'lease_expired');
            } catch (InvalidTransition) {
                continue; // changed under us (e.g. heartbeat/finish raced): leave it
            }
            \App\Models\ExecutionRecoveryEvent::create(['session_id' => $id, 'action' => 'lease_expired', 'reason' => 'No heartbeat before the lease ended.']);
            $expired[] = $id;
        }

        return $expired;
    }

    /** @throws InvalidTransition */
    public function transition(string $id, string $to, ?string $reason = null, ?string $sdkSessionId = null): AgentSession
    {
        [$session, $from, $employee, $project] = DB::transaction(function () use ($id, $to, $reason, $sdkSessionId) {
            $s = AgentSession::whereKey($id)->lockForUpdate()->firstOrFail();
            $from = $s->status;
            if (! SessionStateMachine::can($from, $to)) {
                Audit::record('session.transition', $s, 'denied', ['from' => $from, 'to' => $to]);
                throw new InvalidTransition("Cannot go from $from to $to.");
            }
            $s->status = $to;
            $s->reason = $to === 'running' ? null : ($reason ?? $s->reason);
            if ($sdkSessionId !== null) {
                $s->sdk_session_id = $sdkSessionId;
            }
            if ($to === 'running') {
                $s->started_at ??= now();
                $s->last_heartbeat_at = now();
                $s->lease_expires_at = now()->addSeconds((int) config('agents.lease_seconds'));
            }
            if (SessionStateMachine::isTerminal($to)) {
                $s->ended_at = now();
                $s->lease_expires_at = null;
                if ($s->worktree_lock_id && ($lock = WorktreeLock::find($s->worktree_lock_id))) {
                    $this->locks->release($lock);
                }
            }
            if ($to === 'interrupted') {
                $s->lease_expires_at = null; // the worktree lock is kept
            }
            $s->save();
            Audit::record('session.transition', $s, 'allowed', ['from' => $from, 'to' => $to, 'reason' => $reason]);

            return [$s, $from, Employee::find($s->employee_id), Project::find($s->project_id)];
        });

        $data = ['task_ref' => $session->task_ref, 'project_key' => $project->key, 'session_id' => $session->id];
        if ($reason !== null) {
            $data['reason'] = $reason;
        } elseif ($to === 'stopped') {
            $data['reason'] = 'stopped';
        }
        $this->emit(SessionStateMachine::eventFor($from, $to), $employee->employee_id, $data);
        try {
            $this->taskSync->onTransition($session, $to, $reason);
        } catch (\Throwable $e) {
            report($e); // the session transition is already committed; the task view may lag but never blocks the worker
        }

        return $session;
    }
}
