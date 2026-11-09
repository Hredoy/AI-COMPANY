<?php

namespace App\Http\Controllers;

use App\Models\Project;
use App\Models\ProjectRepository;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Str;

/** Facts the worker-manager needs to place a job. Internal only; never returns secret_ref. */
class InternalRepositoryController extends Controller
{
    public function show(string $repository): JsonResponse
    {
        $repo = Str::isUuid($repository) ? ProjectRepository::find($repository) : null;
        if (! $repo) {
            return response()->json(['error' => ['code' => 'not_found', 'message' => 'Repository not found.']], 404);
        }
        $p = Project::findOrFail($repo->project_id);

        return response()->json(['data' => [
            'id' => $repo->id, 'full_name' => $repo->full_name, 'local_path' => $repo->local_path,
            'default_branch' => $repo->default_branch, 'protected_branches' => $repo->protected_branches,
            'project_key' => $p->key, 'project_priority' => (int) $p->priority,
            'project_deadline' => $p->deadline ? $p->deadline->format('Y-m-d') : null, 'project_status' => $p->status,
        ]]);
    }
}
