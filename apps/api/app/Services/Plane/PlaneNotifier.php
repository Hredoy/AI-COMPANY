<?php

namespace App\Services\Plane;

use App\Models\Task;

/** Best-effort push of a task's new status to Plane. Never throws: Plane being down must not block local work. */
class PlaneNotifier
{
    public function __construct(private PlaneClient $client)
    {
    }

    public function statusChanged(Task $task): void
    {
        if (! $task->plane_id) {
            return;
        }
        $stateId = config("plane.state_map.{$task->status}");
        $planeProject = array_search($task->project()->value('key'), (array) config('plane.project_map'), true);
        if (! $stateId || $planeProject === false) {
            return;
        }
        try {
            $this->client->updateState((string) $planeProject, $task->plane_id, (string) $stateId);
        } catch (\Throwable $e) {
            report($e);
        }
    }
}
