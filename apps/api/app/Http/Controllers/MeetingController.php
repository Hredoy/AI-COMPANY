<?php

namespace App\Http\Controllers;

use App\Models\Meeting;
use App\Models\Project;
use App\Services\Meetings\MeetingProblem;
use App\Services\Meetings\MeetingService;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Str;

class MeetingController extends Controller
{
    public function __construct(private MeetingService $meetings)
    {
    }

    private function err(string $code, string $msg, int $status): JsonResponse
    {
        return response()->json(['error' => ['code' => $code, 'message' => $msg]], $status);
    }

    /** Runs a service call and maps its refusals to the API error shape. */
    private function guard(callable $fn): JsonResponse
    {
        try {
            return $fn();
        } catch (MeetingProblem $e) {
            return $this->err($e->errorCode, $e->getMessage(), $e->httpStatus);
        } catch (AuthorizationException) {
            return $this->err('forbidden', 'An employee is not a member of this project.', 403);
        }
    }

    public function index(Request $request): JsonResponse
    {
        $q = Meeting::query()->latest();
        if ($p = $request->query('project')) {
            $project = Str::isUuid((string) $p) ? Project::find($p) : Project::where('key', $p)->first();
            $q->where('project_id', $project?->id ?? '00000000-0000-0000-0000-000000000000');
        }

        return response()->json(['data' => $q->limit(100)->get()->map->toApi()]);
    }

    public function show(Meeting $meeting): JsonResponse
    {
        return response()->json(['data' => $meeting->toApi(true)]);
    }

    public function store(Request $request, Project $project): JsonResponse
    {
        $d = $request->validate([
            'title' => ['required', 'string', 'min:1', 'max:160'],
            'goal' => ['required', 'string', 'min:1', 'max:4000'],
            'participants' => ['required', 'array', 'min:2', 'max:8'],
            'participants.*' => ['required', 'string', 'distinct', 'max:20'],
            'rounds' => ['nullable', 'integer', 'between:1,5'],
        ]);

        return $this->guard(fn () => response()->json(['data' => $this->meetings->create($project, $d, $request->user())->toApi()], 201));
    }

    public function start(Request $request, Meeting $meeting): JsonResponse
    {
        return $this->guard(fn () => response()->json(['data' => $this->meetings->start($meeting, $request->user())->toApi()]));
    }

    public function advance(Meeting $meeting): JsonResponse
    {
        return $this->guard(fn () => $this->turnResponse($this->meetings->advance($meeting)));
    }

    public function retry(Meeting $meeting): JsonResponse
    {
        return $this->guard(fn () => $this->turnResponse($this->meetings->advance($meeting, true)));
    }

    public function cancel(Request $request, Meeting $meeting): JsonResponse
    {
        return $this->guard(fn () => response()->json(['data' => $this->meetings->cancel($meeting, $request->user())->toApi()]));
    }

    /** @param  array{0: Meeting, 1: \App\Models\MeetingMessage}  $r */
    private function turnResponse(array $r): JsonResponse
    {
        return response()->json(['data' => ['meeting' => $r[0]->toApi(), 'message' => $r[1]->toApi()]]);
    }
}
