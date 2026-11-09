<?php

namespace App\Http\Controllers;

use App\Models\Meeting;
use App\Models\MeetingReport;
use App\Models\Project;
use App\Models\Task;
use App\Services\Meetings\MeetingProblem;
use App\Services\Meetings\MeetingService;
use App\Services\Meetings\ReportParser;
use App\Services\Meetings\ReportService;
use Illuminate\Validation\Rule;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Str;

class MeetingController extends Controller
{
    public function __construct(private MeetingService $meetings, private ReportService $reports)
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

    public function editReport(Request $request, Meeting $meeting): JsonResponse
    {
        $d = $request->validate([
            'summary' => ['required', 'string', 'min:1', 'max:4000'],
            'decisions' => ['present', 'array', 'max:'.ReportParser::MAX_DECISIONS],
            'decisions.*' => ['required', 'string', 'min:1', 'max:500'],
            'action_items' => ['present', 'array', 'max:'.ReportParser::MAX_ITEMS],
            'action_items.*.title' => ['required', 'string', 'min:1', 'max:200'],
            'action_items.*.task_class' => ['required', Rule::in(['coding', 'qa'])],
        ]);

        return $this->guard(fn () => response()->json(['data' => $this->reports->edit($meeting, $d, $request->user())->toApi()]));
    }

    public function approveReport(Request $request, Meeting $meeting): JsonResponse
    {
        return $this->guard(fn () => $this->decision($meeting, $this->reports->approve($meeting, $request->user())));
    }

    public function rejectReport(Request $request, Meeting $meeting): JsonResponse
    {
        $d = $request->validate(['reason' => ['nullable', 'string', 'max:300']]);

        return $this->guard(fn () => $this->decision($meeting, $this->reports->reject($meeting, $d['reason'] ?? null, $request->user())));
    }

    private function decision(Meeting $meeting, MeetingReport $report): JsonResponse
    {
        $tasks = Task::with(['project:id,key', 'assignee:id,employee_id'])->whereIn('id', $report->created_task_ids ?? [])->get()->map->toApi();

        return response()->json(['data' => ['report' => $report->toApi(), 'tasks' => $tasks]]);
    }

    /** @param  array{0: Meeting, 1: \App\Models\MeetingMessage}  $r */
    private function turnResponse(array $r): JsonResponse
    {
        return response()->json(['data' => ['meeting' => $r[0]->toApi(), 'message' => $r[1]->toApi()]]);
    }
}
