<?php

namespace App\Services;

use App\Models\ProjectDependency;
use Illuminate\Validation\ValidationException;

class ProjectGraph
{
    /** Adding "$projectId depends on $dependsOnId" must not let $dependsOnId reach $projectId. */
    public static function assertCanDepend(string $projectId, string $dependsOnId): void
    {
        if ($projectId === $dependsOnId) {
            throw ValidationException::withMessages(['depends_on_project_id' => 'A project cannot depend on itself.']);
        }
        $seen = [$dependsOnId => true];
        $frontier = [$dependsOnId];
        while ($frontier) {
            $next = ProjectDependency::whereIn('project_id', $frontier)->pluck('depends_on_project_id')->all();
            $frontier = [];
            foreach ($next as $id) {
                if ($id === $projectId) {
                    throw ValidationException::withMessages(['depends_on_project_id' => 'This dependency would create a cycle.']);
                }
                if (! isset($seen[$id])) {
                    $seen[$id] = true;
                    $frontier[] = $id;
                }
            }
        }
    }
}
