<?php

namespace App\Http\Controllers;

use App\Models\ApprovalRequest;
use App\Models\PullRequest;
use App\Services\Audit;
use App\Services\GitHub\PullRequestService;
use App\Services\HireService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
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
        $ceo = $request->user();
        if ($approval->type === 'pr_merge') {
            return $this->approveMerge($request, $approval);
        }
        if ($approval->type === 'memory_note') {
            try {
                $ok = app(\App\Services\Memory\MemoryService::class)->approve($approval, $ceo);
            } catch (\App\Services\Memory\NoteUnavailableException $e) {
                return $e->toJsonResponse();
            }
            if (! $ok) {
                return $this->notPending();
            }
            Audit::approval($approval, 'approve', $ceo->id);

            return response()->json(['data' => $approval->fresh()]);
        }

        return $this->decideLocked($approval, 'approve', $ceo->id, function () use ($approval, $ceo) {
            if ($approval->type === 'budget_increase') {
                return app(\App\Services\BudgetService::class)->approveIncrease($approval, $ceo)
                    ? response()->json(['data' => $approval->fresh()]) : $this->notPending();
            }
            $employee = $this->hires->approve($approval, $ceo);

            return $employee ? response()->json(['data' => $employee]) : $this->notPending();
        });
    }

    public function reject(Request $request, ApprovalRequest $approval): JsonResponse
    {
        $ceo = $request->user();
        if ($approval->type === 'pr_merge') {
            // The service audits approval.reject under the approval row lock.
            return app(PullRequestService::class)->rejectMerge($approval, $ceo)
                ? response()->json(['data' => $approval->fresh()]) : $this->notPending();
        }
        if ($approval->type === 'memory_note') {
            try {
                $ok = app(\App\Services\Memory\MemoryService::class)->reject($approval, $ceo);
            } catch (\App\Services\Memory\NoteUnavailableException $e) {
                return $e->toJsonResponse();
            }
            if (! $ok) {
                return $this->notPending();
            }
            Audit::approval($approval, 'reject', $ceo->id);

            return response()->json(['data' => $approval->fresh()]);
        }

        return $this->decideLocked($approval, 'reject', $ceo->id, function () use ($approval, $ceo) {
            if ($approval->type === 'budget_increase') {
                app(\App\Services\BudgetService::class)->rejectIncrease($approval, $ceo);
            } else {
                $this->hires->reject($approval, $ceo);
            }

            return response()->json(['data' => $approval->fresh()]);
        });
    }

    /**
     * For services that are idempotent on replay (hire, budget): hold the approval row lock around the decision so the
     * approval.approve|reject audit is written exactly once, by the call that moved it out of pending.
     */
    private function decideLocked(ApprovalRequest $approval, string $verb, string $userId, \Closure $decide): JsonResponse
    {
        return DB::transaction(function () use ($approval, $verb, $userId, $decide) {
            $locked = ApprovalRequest::whereKey($approval->id)->lockForUpdate()->first();
            $wasPending = $locked?->status === 'pending';
            $response = $decide();
            $target = $verb === 'approve' ? 'approved' : 'rejected';
            if ($wasPending && ApprovalRequest::whereKey($approval->id)->value('status') === $target) {
                Audit::approval($locked, $verb, $userId);
            }

            return $response;
        });
    }

    private function approveMerge(Request $request, ApprovalRequest $approval): JsonResponse
    {
        $prs = app(PullRequestService::class);
        $response = PullRequestController::guard(function () use ($prs, $request, $approval) {
            if (! $prs->approveMerge($approval, $request->user())) {
                $void = $approval->fresh()?->payload['void_reason'] ?? null;
                if (in_array($void, ['head_changed', 'base_changed'], true)) {
                    return response()->json(['error' => ['code' => $void, 'message' => 'This merge request no longer matches the pull request and cannot be used.']], 409);
                }

                return $this->notPending();
            }

            return response()->json(['data' => $approval->fresh(), 'pull_request' => PullRequest::find($approval->payload['pr_id'] ?? null)?->toApi()]);
        });
        $body = $response->getData(true);
        if ($response->getStatusCode() >= 400 && is_array($body) && ($body['error']['code'] ?? null) !== 'not_pending') {
            // Decided, but the merge did not run: return the error with the current approval and pull request.
            $body['data'] = $approval->fresh();
            $body['pull_request'] = PullRequest::find($approval->payload['pr_id'] ?? null)?->toApi();
            $response->setData($body);
        }

        return $response;
    }

    private function notPending(): JsonResponse
    {
        return response()->json(['error' => ['code' => 'not_pending', 'message' => 'This request was already decided.']], 409);
    }
}
