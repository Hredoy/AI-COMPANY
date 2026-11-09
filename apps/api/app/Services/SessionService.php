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
    public function __construct(private WorktreeLocks $locks, private BudgetService $budget, private EventPublisher $events)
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
                    'budget_cap_cents' => $spec['budget_cap_cents'] ?? null,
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
        $this->events->publish(SessionStateMachine::eventFor($from, $to), $employee->employee_id, $data, 'worker-manager');

        return $session;
    }
}
