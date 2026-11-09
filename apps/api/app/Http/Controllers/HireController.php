<?php

namespace App\Http\Controllers;

use App\Models\ApprovalRequest;
use App\Services\HireService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

class HireController extends Controller
{
    public function __construct(private HireService $hires)
    {
    }

    public function hire(Request $request): JsonResponse
    {
        $spec = $request->validate([
            'template_key' => ['required', 'string', 'max:80'],
            'name' => ['nullable', 'string', 'max:120'],
            'seniority' => ['nullable', Rule::in(['junior', 'mid', 'senior', 'lead'])],
            'manager_id' => ['nullable', 'uuid', 'exists:employees,id'],
            'instruction' => ['nullable', 'string', 'max:2000'],
            'idempotency_key' => ['nullable', 'string', 'max:100'],
        ]);
        [$req, $created] = $this->hires->propose($spec, $request->user());

        return response()->json(['data' => $req], $created ? 201 : 200);
    }

    public function index(): JsonResponse
    {
        return response()->json(['data' => ApprovalRequest::orderByDesc('created_at')->limit(200)->get()]);
    }

    public function approve(Request $request, ApprovalRequest $approval): JsonResponse
    {
        if ($approval->type === 'memory_note') {
            try {
                $ok = app(\App\Services\Memory\MemoryService::class)->approve($approval, $request->user());
            } catch (\App\Services\Memory\NoteUnavailableException) {
                return response()->json(['error' => ['code' => 'note_unavailable', 'message' => 'The note file is missing or unreadable; fix it in the vault first.']], 409);
            }
            if (! $ok) {
                return response()->json(['error' => ['code' => 'not_pending', 'message' => 'This request was already decided.']], 409);
            }

            return response()->json(['data' => $approval->fresh()]);
        }
        if ($approval->type === 'budget_increase') {
            if (! app(\App\Services\BudgetService::class)->approveIncrease($approval, $request->user())) {
                return response()->json(['error' => ['code' => 'not_pending', 'message' => 'This request was already decided.']], 409);
            }

            return response()->json(['data' => $approval->fresh()]);
        }
        $employee = $this->hires->approve($approval, $request->user());
        if (! $employee) {
            return response()->json(['error' => ['code' => 'not_pending', 'message' => 'This request was already decided.']], 409);
        }

        return response()->json(['data' => $employee]);
    }

    public function reject(Request $request, ApprovalRequest $approval): JsonResponse
    {
        if ($approval->type === 'memory_note') {
            try {
                $ok = app(\App\Services\Memory\MemoryService::class)->reject($approval, $request->user());
            } catch (\App\Services\Memory\NoteUnavailableException) {
                return response()->json(['error' => ['code' => 'note_unavailable', 'message' => 'The note file is missing or unreadable; fix it in the vault first.']], 409);
            }
            if (! $ok) {
                return response()->json(['error' => ['code' => 'not_pending', 'message' => 'This request was already decided.']], 409);
            }

            return response()->json(['data' => $approval->fresh()]);
        }
        if ($approval->type === 'budget_increase') {
            app(\App\Services\BudgetService::class)->rejectIncrease($approval, $request->user());

            return response()->json(['data' => $approval->fresh()]);
        }
        $this->hires->reject($approval, $request->user());

        return response()->json(['data' => $approval->fresh()]);
    }
}
