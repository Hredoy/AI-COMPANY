<?php

namespace App\Http\Controllers;

use App\Models\ApprovalRequest;
use App\Models\PullRequest;
use App\Services\Audit;
use App\Services\GitHub\PullRequestService;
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
        if ($approval->type === 'pr_merge') {
            return $this->decided('approve', $approval, $request, fn () => $this->approveMerge($request, $approval));
        }

        return $this->decided('approve', $approval, $request, fn () => $this->approveOther($request, $approval));
    }

    public function reject(Request $request, ApprovalRequest $approval): JsonResponse
    {
        return $this->decided('reject', $approval, $request, fn () => $this->rejectAny($request, $approval));
    }

    /** Audits every approve/reject that this CEO actually decided (pending before, decided by them after). */
    private function decided(string $verb, ApprovalRequest $approval, Request $request, \Closure $fn): JsonResponse
    {
        $wasPending = $approval->status === 'pending';
        try {
            return $fn();
        } finally {
            $now = $approval->fresh();
            $target = $verb === 'approve' ? 'approved' : 'rejected';
            if ($wasPending && $now && $now->status === $target && $now->decided_by === $request->user()->id) {
                Audit::record("approval.$verb", $approval, 'allowed', ['type' => $approval->type, 'subject_id' => $approval->subject_id], $request->user()->id);
            }
        }
    }

    private function approveMerge(Request $request, ApprovalRequest $approval): JsonResponse
    {
        $error = null;
        $response = PullRequestController::guard(function () use ($request, $approval) {
            if (! app(PullRequestService::class)->approveMerge($approval, $request->user())) {
                return response()->json(['error' => ['code' => 'not_pending', 'message' => 'This request was already decided.']], 409);
            }

            return response()->json(['data' => $approval->fresh(), 'pull_request' => PullRequest::find($approval->payload['pr_id'] ?? null)?->toApi()]);
        });
        if ($response->getStatusCode() >= 400 && $response->getData(true)['error']['code'] !== 'not_pending') {
            // The approval was decided but the merge did not run: return the error with the current records.
            $body = $response->getData(true);
            $body['data'] = $approval->fresh();
            $body['pull_request'] = PullRequest::find($approval->payload['pr_id'] ?? null)?->toApi();
            $response->setData($body);
        }

        return $response;
    }

    private function approveOther(Request $request, ApprovalRequest $approval): JsonResponse
    {
        if ($approval->type === 'memory_note') {
            try {
                $ok = app(\App\Services\Memory\MemoryService::class)->approve($approval, $request->user());
            } catch (\App\Services\Memory\NoteUnavailableException $e) {
                return $e->toJsonResponse();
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

    private function rejectAny(Request $request, ApprovalRequest $approval): JsonResponse
    {
        if ($approval->type === 'pr_merge') {
            if (! app(PullRequestService::class)->rejectMerge($approval, $request->user())) {
                return response()->json(['error' => ['code' => 'not_pending', 'message' => 'This request was already decided.']], 409);
            }

            return response()->json(['data' => $approval->fresh()]);
        }
        if ($approval->type === 'memory_note') {
            try {
                $ok = app(\App\Services\Memory\MemoryService::class)->reject($approval, $request->user());
            } catch (\App\Services\Memory\NoteUnavailableException $e) {
                return $e->toJsonResponse();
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
