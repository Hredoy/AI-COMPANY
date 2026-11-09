<?php

namespace App\Http\Controllers;

use App\Models\Project;
use App\Models\ProjectDependency;
use App\Services\Audit;
use App\Services\ProjectGraph;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;

class ProjectDependencyController extends Controller
{
    public function index(Project $project): JsonResponse
    {
        $cols = ['projects.id', 'projects.key', 'projects.name', 'projects.status'];

        return response()->json([
            'upstream' => Project::select($cols)->whereIn('id', ProjectDependency::where('project_id', $project->id)->select('depends_on_project_id'))->orderBy('key')->get(),
            'downstream' => Project::select($cols)->whereIn('id', ProjectDependency::where('depends_on_project_id', $project->id)->select('project_id'))->orderBy('key')->get(),
        ]);
    }

    public function store(Request $request, Project $project): JsonResponse
    {
        $data = $request->validate([
            'depends_on_project_id' => ['required', 'uuid', 'exists:projects,id'],
            'note' => ['nullable', 'string', 'max:300'],
        ]);
        ProjectGraph::assertCanDepend($project->id, $data['depends_on_project_id']);
        $dep = ProjectDependency::firstOrCreate(
            ['project_id' => $project->id, 'depends_on_project_id' => $data['depends_on_project_id']],
            ['note' => $data['note'] ?? null],
        );
        if ($dep->wasRecentlyCreated) {
            Audit::record('project.dependency.add', $project, 'allowed', ['depends_on' => $data['depends_on_project_id']]);
        }

        return response()->json(['data' => $dep], $dep->wasRecentlyCreated ? 201 : 200);
    }

    public function destroy(Project $project, Project $dependsOn): Response
    {
        ProjectDependency::where('project_id', $project->id)->where('depends_on_project_id', $dependsOn->id)->delete();
        Audit::record('project.dependency.remove', $project, 'allowed', ['depends_on' => $dependsOn->id]);

        return response()->noContent();
    }
}
