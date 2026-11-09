<?php

namespace App\Http\Controllers;

use App\Models\AgentSession;
use App\Services\BudgetBlocked;
use App\Services\InvalidTransition;
use App\Services\SessionService;
use App\Services\WorktreeBusy;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class InternalSessionController extends Controller
{
    public function __construct(private SessionService $sessions)
    {
    }

    private function err(string $code, string $msg, int $status): JsonResponse
    {
        return response()->json(['error' => ['code' => $code, 'message' => $msg]], $status);
    }

    public function store(Request $request): JsonResponse
    {
        $spec = $request->validate([
            'employee_id' => ['required', 'string', 'max:20'],
            'repository_id' => ['required', 'uuid'],
            'task_ref' => ['required', 'string', 'max:120'],
            'idempotency_key' => ['required', 'string', 'max:160'],
            'worktree_path' => ['required', 'string', 'min:1', 'max:500'],
            'branch' => ['required', 'string', 'max:200'],
            'budget_cap_cents' => ['nullable', 'integer', 'min:0'],
            'task_id' => ['nullable', 'uuid', 'exists:tasks,id'],
        ]);
        try {
            [$session, $replay] = $this->sessions->start($spec);
        } catch (\InvalidArgumentException $e) {
            return $this->err('validation_failed', $e->getMessage(), 422);
        } catch (AuthorizationException) {
            return $this->err('forbidden', 'Employee is not a member of this project.', 403);
        } catch (BudgetBlocked $e) {
            return $this->err('budget_exceeded', $e->getMessage(), 409);
        } catch (WorktreeBusy $e) {
            return $this->err('worktree_busy', $e->getMessage(), 409);
        }

        return response()->json(['data' => $session->toArray() + ['idempotent_replay' => $replay]], $replay ? 200 : 201);
    }

    private function missing(string $session): bool
    {
        return ! Str::isUuid($session) || ! AgentSession::whereKey($session)->exists();
    }

    public function index(Request $request): JsonResponse
    {
        $q = AgentSession::query()->with('employee:id,employee_id')
            ->withCount(['recoveryEvents as recovery_count' => fn ($r) => $r->where('action', '<>', 'lease_expired')])
            ->orderBy('created_at');
        if ($status = $request->query('status')) {
            $q->whereIn('status', explode(',', (string) $status));
        }

        return response()->json(['data' => $q->limit(200)->get()->map(fn ($s) => $s->toArray() + ['employee_code' => $s->employee->employee_id])]);
    }

    public function heartbeat(string $session): JsonResponse
    {
        if ($this->missing($session)) {
            return $this->err('not_found', 'Session not found.', 404);
        }
        try {
            $s = $this->sessions->heartbeat($session);
        } catch (InvalidTransition $e) {
            return $this->err('invalid_transition', $e->getMessage(), 409);
        }

        return response()->json(['data' => ['lease_expires_at' => $s->lease_expires_at]]);
    }

    public function cost(Request $request, string $session): JsonResponse
    {
        if ($this->missing($session)) {
            return $this->err('not_found', 'Session not found.', 404);
        }
        $d = $request->validate(['cents' => ['required', 'integer', 'min:0'], 'key' => ['required', 'string', 'max:100']]);

        return response()->json(['data' => ['can_continue' => $this->sessions->recordCost($session, $d['cents'], $d['key'])]]);
    }

    public function logs(Request $request, string $session): JsonResponse
    {
        if ($this->missing($session)) {
            return $this->err('not_found', 'Session not found.', 404);
        }
        $d = $request->validate([
            'lines' => ['required', 'array', 'min:1', 'max:100'],
            'lines.*.level' => ['nullable', Rule::in(['debug', 'info', 'warn', 'error'])],
            'lines.*.message' => ['required', 'string', 'max:4000'],
        ]);
        \Illuminate\Support\Facades\DB::transaction(function () use ($session, $d) {
            AgentSession::whereKey($session)->lockForUpdate()->first(); // serialises seq assignment
            $seq = (int) \App\Models\ExecutionLog::where('session_id', $session)->max('seq');
            foreach ($d['lines'] as $line) {
                \App\Models\ExecutionLog::create(['session_id' => $session, 'seq' => ++$seq, 'level' => $line['level'] ?? 'info', 'message' => $line['message']]);
            }
        });

        return response()->json(['data' => ['accepted' => count($d['lines'])]], 201);
    }

    public function recovery(Request $request, string $session): JsonResponse
    {
        if ($this->missing($session)) {
            return $this->err('not_found', 'Session not found.', 404);
        }
        $d = $request->validate([
            'action' => ['required', Rule::in(['resume', 'restart', 'reassign', 'fail'])],
            'reason' => ['nullable', 'string', 'max:300'],
            'details' => ['nullable', 'array'],
        ]);
        $e = \App\Models\ExecutionRecoveryEvent::create(['session_id' => $session] + array_intersect_key($d, array_flip(['action', 'reason', 'details'])));

        return response()->json(['data' => $e], 201);
    }

    public function expireLeases(): JsonResponse
    {
        return response()->json(['data' => ['expired' => $this->sessions->expireLeases()]]);
    }

    public function transition(Request $request, string $session): JsonResponse
    {
        if ($this->missing($session)) {
            return $this->err('not_found', 'Session not found.', 404);
        }
        $data = $request->validate([
            'to' => ['required', Rule::in(['running', 'waiting', 'blocked', 'completed', 'failed', 'interrupted', 'stopped'])],
            'reason' => ['nullable', 'string', 'max:200'],
            'sdk_session_id' => ['nullable', 'string', 'max:200'],
        ]);
        try {
            $s = $this->sessions->transition($session, $data['to'], $data['reason'] ?? null, $data['sdk_session_id'] ?? null);
        } catch (InvalidTransition $e) {
            return $this->err('invalid_transition', $e->getMessage(), 409);
        }

        return response()->json(['data' => $s]);
    }
}
