<?php

namespace App\Http\Controllers;

use App\Models\Finding;
use App\Models\Task;
use App\Services\FindingService;
use App\Services\FindingStateConflict;
use App\Services\InvalidTaskTransition;
use App\Services\Quality\NoReviewer;
use App\Services\Quality\ReviewService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

class FindingController extends Controller
{
    public function __construct(private FindingService $findings, private ReviewService $reviews)
    {
    }

    public function index(Task $task): JsonResponse
    {
        return response()->json([
            'data' => Finding::where('task_id', $task->id)->orderByDesc('created_at')->limit(200)->get()->map->toApi()->values(),
            'blocking' => $this->findings->blocking($task)->map->toApi()->values(),
        ]);
    }

    public function store(Request $request, Task $task): JsonResponse
    {
        $d = $request->validate([
            'stage' => ['required', Rule::in(['qa', 'security'])],
            'severity' => ['required', Rule::in(['critical', 'high', 'medium', 'low', 'info'])],
            'title' => ['required', 'string', 'min:1', 'max:160'],
            'detail' => ['nullable', 'string', 'max:2000'],
        ]);
        $f = $this->findings->add($task, $d, 'human', $request->user()->id);
        if (! $f) {
            return response()->json(['error' => ['code' => 'duplicate_finding', 'message' => 'An identical open finding already exists.']], 409);
        }

        return response()->json(['data' => $f->toApi()], 201);
    }

    public function fix(Request $request, Finding $finding): JsonResponse
    {
        if ($finding->status !== 'open') {
            return $this->invalidState($finding);
        }
        try {
            $f = $this->findings->markFixed($finding, $request->user());
        } catch (FindingStateConflict $e) {
            return $this->invalidState($finding->refresh());
        }

        return response()->json(['data' => $f->toApi()]);
    }

    public function waive(Request $request, Finding $finding): JsonResponse
    {
        $d = $request->validate(['reason' => ['required', 'string', 'min:1', 'max:500']]);
        if (! in_array($finding->status, ['open', 'waived'], true)) {
            return $this->invalidState($finding);
        }
        try {
            $f = $this->findings->waive($finding, $d['reason'], $request->user());
        } catch (FindingStateConflict $e) {
            return $this->invalidState($finding->refresh());
        }

        return response()->json(['data' => $f->toApi()]);
    }

    public function review(Request $request, Task $task): JsonResponse
    {
        try {
            return response()->json(['data' => $this->reviews->run($task, $request->user())]);
        } catch (NoReviewer $e) {
            return response()->json(['error' => ['code' => 'no_reviewer', 'message' => $e->getMessage()]], 409);
        } catch (InvalidTaskTransition $e) {
            return TaskController::conflict($e);
        }
    }

    private function invalidState(Finding $f): JsonResponse
    {
        return response()->json(['error' => ['code' => 'invalid_state', 'message' => "Finding is {$f->status}, not open."]], 409);
    }
}
