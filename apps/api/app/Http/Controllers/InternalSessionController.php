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

    public function transition(Request $request, string $session): JsonResponse
    {
        if (! Str::isUuid($session) || ! AgentSession::whereKey($session)->exists()) {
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
