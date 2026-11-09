<?php

namespace App\Http\Controllers;

use App\Models\Employee;
use App\Models\Project;
use App\Models\Task;
use App\Models\ProjectRepository;
use App\Models\TaskAssignment;
use App\Services\AssignmentService;
use App\Services\DispatchFailed;
use App\Services\TaskDispatcher;
use App\Services\InvalidTaskTransition;
use App\Services\NoCandidate;
use App\Services\PrecedenceConflict;
use Illuminate\Auth\Access\AuthorizationException;
use App\Services\TaskActor;
use App\Services\TaskService;
use App\Services\TaskStateMachine;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class TaskController extends Controller
{
    public function __construct(private TaskService $tasks, private AssignmentService $assignments, private TaskDispatcher $dispatcher)
    {
    }

    public static function conflict(InvalidTaskTransition $e): JsonResponse
    {
        if ($e instanceof \App\Services\ReleaseBlocked) {
            return response()->json(['error' => ['code' => 'release_blocked', 'message' => $e->getMessage(), 'details' => ['findings' => $e->findings->map(fn ($f) => [
                'id' => $f->id, 'severity' => $f->severity, 'title' => $f->title, 'stage' => $f->stage,
            ])->values()->all()]]], 409);
        }

        return response()->json(['error' => ['code' => 'invalid_transition', 'message' => $e->getMessage()]], 409);
    }

    public function index(Request $request): JsonResponse
    {
        $request->validate(['status' => ['nullable', Rule::in(TaskStateMachine::STATUSES)]]);
        $q = Task::query()->select('tasks.*')
            ->addSelect(['assignment_reason' => TaskAssignment::select('reason')->whereColumn('task_id', 'tasks.id')->whereNull('released_at')->limit(1)])
            ->with(['project:id,key', 'assignee:id,employee_id'])->latest();
        if ($p = $request->query('project')) {
            $project = Str::isUuid((string) $p) ? Project::find($p) : Project::where('key', $p)->first();
            $q->where('project_id', $project?->id ?? '00000000-0000-0000-0000-000000000000');
        }
        if ($s = $request->query('status')) {
            $q->where('status', $s);
        }
        if ($a = $request->query('assignee')) {
            $q->where('assignee_employee_id', Employee::where('employee_id', $a)->value('id') ?? '00000000-0000-0000-0000-000000000000');
        }

        return response()->json(['data' => $q->limit(200)->get()->map->toApi()]);
    }

    public function show(Task $task): JsonResponse
    {
        $data = $task->load(['project:id,key', 'assignee:id,employee_id'])->toApi();
        $open = \App\Models\Finding::where('task_id', $task->id)->where('status', 'open')->selectRaw('severity, count(*) c')->groupBy('severity')->pluck('c', 'severity');
        $data['findings_open'] = ['critical' => (int) ($open['critical'] ?? 0), 'high' => (int) ($open['high'] ?? 0), 'total' => (int) $open->sum()];

        return response()->json(['data' => $data]);
    }

    public function store(Request $request, Project $project): JsonResponse
    {
        $d = $request->validate([
            'title' => ['required', 'string', 'min:1', 'max:200'],
            'description' => ['nullable', 'string', 'max:20000'],
            'task_class' => ['nullable', Rule::in(['coding', 'qa'])],
            'priority' => ['nullable', 'integer', 'between:1,5'],
        ]);
        $task = $this->tasks->create($project, $d, $request->user());

        return response()->json(['data' => $task->load(['project:id,key', 'assignee:id,employee_id'])->toApi()], 201);
    }

    public function plan(Request $request, Task $task): JsonResponse
    {
        $d = $request->validate(['plan' => ['required', 'string', 'min:1', 'max:20000']]);
        try {
            $t = $this->tasks->plan($task, $d['plan'], $request->user());
        } catch (InvalidTaskTransition $e) {
            return self::conflict($e);
        }

        return response()->json(['data' => $t->load(['project:id,key', 'assignee:id,employee_id'])->toApi()]);
    }

    public function assign(Request $request, Task $task): JsonResponse
    {
        $d = $request->validate([
            'employee_id' => ['nullable', 'string', 'max:20', 'exists:employees,employee_id', 'required_without:auto'],
            'auto' => ['nullable', 'boolean'],
        ]);
        $err = fn (string $code, string $msg, int $status) => response()->json(['error' => ['code' => $code, 'message' => $msg]], $status);
        $by = $request->user();
        try {
            if (! empty($d['auto'])) {
                $t = $this->assignments->autoAssign($task, $by);
            } else {
                $t = $this->assignments->assign($task, Employee::where('employee_id', $d['employee_id'])->firstOrFail(), $by, $by->role === 'ceo' ? 'ceo' : 'manager');
            }
        } catch (PrecedenceConflict $e) {
            return $err('precedence', $e->getMessage(), 409);
        } catch (NoCandidate $e) {
            return $err('no_candidate', $e->getMessage(), 409);
        } catch (InvalidTaskTransition $e) {
            return self::conflict($e);
        } catch (AuthorizationException) {
            return $err('forbidden', 'Employee is not a member of this project.', 403);
        } catch (\InvalidArgumentException $e) {
            return $err('validation_failed', $e->getMessage(), 422);
        }

        return response()->json(['data' => $t->load(['project:id,key', 'assignee:id,employee_id'])->toApi()]);
    }

    public function dispatch(Request $request, Task $task): JsonResponse
    {
        $d = $request->validate(['repository_id' => ['required', 'uuid', 'exists:project_repositories,id']]);
        $err = fn (string $code, string $msg, int $status) => response()->json(['error' => ['code' => $code, 'message' => $msg]], $status);
        try {
            $out = $this->dispatcher->dispatch($task, ProjectRepository::findOrFail($d['repository_id']), $request->user());
        } catch (InvalidTaskTransition $e) {
            return self::conflict($e);
        } catch (\InvalidArgumentException $e) {
            return $err('validation_failed', $e->getMessage(), 422);
        } catch (DispatchFailed $e) {
            return $err($e->errorCode, $e->getMessage(), $e->httpStatus);
        }

        return response()->json(['data' => $out], 202);
    }

    private const NEXT_STAGE = ['in_review' => 'qa', 'qa' => 'security_review', 'security_review' => 'awaiting_approval'];

    public function advance(Request $request, Task $task): JsonResponse
    {
        $d = $request->validate(['from' => ['nullable', 'string', 'max:30']]);
        if (isset($d['from']) && $d['from'] !== $task->status) {
            return response()->json(['error' => ['code' => 'invalid_transition', 'message' => "Task is no longer in {$d['from']}; it is in {$task->status}."]], 409);
        }
        $to = self::NEXT_STAGE[$task->status] ?? null;
        if (! $to) {
            return response()->json(['error' => ['code' => 'invalid_transition', 'message' => "Cannot advance a task in {$task->status}."]], 409);
        }
        $by = $request->user();
        try {
            $t = $this->tasks->move($task, $to, TaskActor::user($by->role, $by->id), [], 'advanced', 'task.advance', $by->id);
        } catch (InvalidTaskTransition $e) {
            return self::conflict($e);
        }

        return response()->json(['data' => $t->load(['project:id,key', 'assignee:id,employee_id'])->toApi()]);
    }

    public function approve(Request $request, Task $task): JsonResponse
    {
        $by = $request->user();
        try {
            $t = $this->tasks->move($task, 'done', TaskActor::user($by->role, $by->id), [], 'approved', 'task.approve', $by->id);
        } catch (InvalidTaskTransition $e) {
            return self::conflict($e);
        }

        return response()->json(['data' => $t->load(['project:id,key', 'assignee:id,employee_id'])->toApi()]);
    }

    public function cancel(Request $request, Task $task): JsonResponse
    {
        $d = $request->validate(['reason' => ['nullable', 'string', 'max:300']]);
        try {
            $t = $this->tasks->cancel($task, $d['reason'] ?? null, $request->user());
        } catch (InvalidTaskTransition $e) {
            return self::conflict($e);
        }

        return response()->json(['data' => $t->load(['project:id,key', 'assignee:id,employee_id'])->toApi()]);
    }
}
