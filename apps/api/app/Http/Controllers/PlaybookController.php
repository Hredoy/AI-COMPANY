<?php

namespace App\Http\Controllers;

use App\Models\Playbook;
use App\Models\Project;
use App\Services\Audit;
use App\Services\TaskService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

class PlaybookController extends Controller
{
    public function __construct(private TaskService $tasks) {}

    public function index(): JsonResponse
    {
        return response()->json(['data' => Playbook::orderBy('name')->get()->map->toApi()->all()]);
    }

    public function show(Playbook $playbook): JsonResponse
    {
        return response()->json(['data' => $playbook->toApi()]);
    }

    public function store(Request $request): JsonResponse
    {
        $d = $request->validate([
            'name' => ['required', 'string', 'min:1', 'max:100', function ($a, $v, $fail) {
                if (trim((string) $v) === '' || DB::table('playbooks')->whereRaw('lower(name) = ?', [mb_strtolower(trim((string) $v))])->exists()) {
                    $fail('A playbook with this name already exists.');
                }
            }],
            'description' => ['nullable', 'string', 'max:2000'],
            'steps' => ['required', 'array', 'min:1', 'max:20'],
            'steps.*.title' => ['required', 'string', 'max:200', 'regex:/\S/'],
            'steps.*.description' => ['nullable', 'string', 'max:5000'],
            'steps.*.task_class' => ['nullable', Rule::in(['coding', 'qa'])],
            'steps.*.priority' => ['nullable', 'integer', 'between:1,5'],
        ]);
        $steps = array_map(fn ($s) => [
            'title' => trim($s['title']), 'description' => $s['description'] ?? null,
            'task_class' => $s['task_class'] ?? 'coding', 'priority' => (int) ($s['priority'] ?? 3),
        ], array_values($d['steps']));

        $pb = Playbook::create(['name' => trim($d['name']), 'description' => $d['description'] ?? null, 'steps' => $steps, 'created_by' => $request->user()->id]);
        Audit::record('playbook.create', $pb, 'allowed', ['name' => $pb->name, 'steps' => count($steps)], $request->user()->id);

        return response()->json(['data' => $pb->toApi()], 201);
    }

    public function instantiate(Request $request, Playbook $playbook): JsonResponse
    {
        $d = $request->validate(['project_id' => ['required', 'uuid', 'exists:projects,id']]);
        $project = Project::findOrFail($d['project_id']);
        $total = count($playbook->steps);

        $made = DB::transaction(function () use ($playbook, $project, $total, $request) {
            $out = [];
            foreach ($playbook->steps as $i => $s) {
                $note = "From playbook \"{$playbook->name}\", step ".($i + 1)." of {$total}.";
                $out[] = $this->tasks->create($project, [
                    'title' => $s['title'], 'task_class' => $s['task_class'], 'priority' => $s['priority'],
                    'description' => trim(($s['description'] ?? '')."\n\n".$note),
                ], $request->user());
            }
            Audit::record('playbook.instantiate', $playbook, 'allowed', ['project' => $project->key, 'tasks' => count($out)], $request->user()->id);

            return $out;
        });

        return response()->json(['data' => array_map(fn ($t) => $t->load(['project:id,key', 'assignee:id,employee_id'])->toApi(), $made)], 201);
    }

    public function destroy(Request $request, Playbook $playbook): JsonResponse
    {
        Audit::record('playbook.delete', $playbook, 'allowed', ['name' => $playbook->name], $request->user()->id);
        $playbook->delete();

        return response()->json(['data' => ['deleted' => true]]);
    }
}
