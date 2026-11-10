<?php

namespace App\Http\Controllers;

use App\Models\Project;
use App\Services\Audit;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

class ProjectController extends Controller
{
    public function index(): JsonResponse
    {
        $projects = Project::with('budget')->orderBy('key')->get();
        $deps = \Illuminate\Support\Facades\DB::table('project_dependencies as d')
            ->join('projects as up', 'up.id', '=', 'd.depends_on_project_id')
            ->select('d.project_id', 'up.key')->orderBy('up.key')->get()->groupBy('project_id');
        foreach ($projects as $p) {
            $p->setAttribute('depends_on', ($deps[$p->id] ?? collect())->pluck('key')->values()->all());
        }

        return response()->json(['data' => $projects]);
    }

    public function show(Project $project): JsonResponse
    {
        return response()->json(['data' => $project->load(['repositories', 'environments', 'budget'])]);
    }

    public function store(Request $request): JsonResponse
    {
        $data = $request->validate([
            'key' => ['required', 'string', 'regex:/^[A-Z0-9]{2,12}$/', 'unique:projects,key'],
            'name' => ['required', 'string', 'max:160'],
            'priority' => ['nullable', 'integer', 'between:1,5'],
            'deadline' => ['nullable', 'date'],
            'instructions' => ['nullable', 'string', 'max:20000'],
        ]);
        $p = Project::create($data + ['status' => 'active']);
        Audit::record('project.create', $p);

        return response()->json(['data' => $p->fresh()], 201);
    }

    public function update(Request $request, Project $project): JsonResponse
    {
        $data = $request->validate([
            'name' => ['sometimes', 'string', 'max:160'],
            'status' => ['sometimes', Rule::in(['active', 'paused', 'completed', 'archived'])],
            'priority' => ['sometimes', 'integer', 'between:1,5'],
            'deadline' => ['sometimes', 'nullable', 'date'],
            'instructions' => ['sometimes', 'nullable', 'string', 'max:20000'],
        ]);
        $project->update($data);
        Audit::record('project.update', $project, 'allowed', array_keys($data));

        return response()->json(['data' => $project->fresh()]);
    }

    public function addRepository(Request $request, Project $project): JsonResponse
    {
        $data = $request->validate([
            'provider' => ['required', Rule::in(['github'])],
            'full_name' => ['required', 'string', 'regex:/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/', Rule::unique('project_repositories')->where('project_id', $project->id)],
            'default_branch' => ['nullable', 'string', 'max:100'],
            'protected_branches' => ['nullable', 'array'],
            // Exact branch names only: globs are not evaluated, so reject them rather than silently not protecting.
            'protected_branches.*' => ['string', 'max:100', 'not_regex:/[*?]/'],
            // A pointer like "cred:name", never a token: reject anything that looks like a raw secret.
            'secret_ref' => ['nullable', 'string', 'max:120', 'regex:/^cred:[A-Za-z0-9_.-]+$/'],
        ]);
        $data['default_branch'] = $data['default_branch'] ?? 'main';
        $data['protected_branches'] = $data['protected_branches'] ?? ['main'];
        $repo = $project->repositories()->create($data);
        Audit::record('project.repository.add', $project, 'allowed', ['full_name' => $repo->full_name]);

        return response()->json(['data' => $repo], 201);
    }

    public function addEnvironment(Request $request, Project $project): JsonResponse
    {
        $data = $request->validate([
            'name' => ['required', 'string', 'max:60', Rule::unique('project_environments')->where('project_id', $project->id)],
            'kind' => ['required', Rule::in(['dev', 'staging', 'production'])],
            'url' => ['nullable', 'url', 'max:300'],
            'requires_approval' => ['nullable', 'boolean'],
        ]);
        $data['requires_approval'] = $data['kind'] === 'production' ? true : (bool) ($data['requires_approval'] ?? false);
        $env = $project->environments()->create($data);
        Audit::record('project.environment.add', $project, 'allowed', ['name' => $env->name, 'kind' => $env->kind]);

        return response()->json(['data' => $env], 201);
    }
}
