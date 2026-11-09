<?php

namespace App\Http\Controllers;

use App\Models\AgentSession;
use App\Models\ExecutionLog;
use Illuminate\Http\JsonResponse;

/** Read-only staff view. Never exposes idempotency keys or worktree lock internals. */
class SessionController extends Controller
{
    public function index(): JsonResponse
    {
        $rows = AgentSession::query()->with(['employee:id,employee_id', 'project:id,key'])->latest()->limit(100)->get()
            ->map(fn ($s) => [
                'id' => $s->id, 'employee_id' => $s->employee->employee_id, 'project_key' => $s->project->key, 'task_ref' => $s->task_ref,
                'branch' => $s->branch, 'status' => $s->status, 'reason' => $s->reason, 'cost_cents' => (int) $s->cost_cents,
                'last_heartbeat_at' => $s->last_heartbeat_at, 'started_at' => $s->started_at, 'ended_at' => $s->ended_at,
            ]);

        return response()->json(['data' => $rows]);
    }

    public function logs(AgentSession $session): JsonResponse
    {
        return response()->json(['data' => ExecutionLog::where('session_id', $session->id)->orderBy('seq')->limit(500)->get(['seq', 'level', 'message', 'created_at'])]);
    }
}
