<?php

namespace App\Services\Plane;

use App\Models\Project;
use App\Models\Task;
use App\Services\Audit;
use App\Services\TaskActor;
use App\Services\TaskService;

/**
 * Applies a Plane work-item event. Plane owns title, description and priority of tasks that originate there;
 * it never owns execution state: status and assignee are decided locally and are never touched here.
 */
class PlaneSync
{
    private const PRIORITY = ['urgent' => 1, 'high' => 2, 'medium' => 3, 'low' => 4, 'none' => 3];

    public function __construct(private TaskService $tasks)
    {
    }

    /** @return 'processed'|'ignored' */
    public function apply(string $event, array $data, Project $project): string
    {
        $planeId = (string) ($data['id'] ?? '');
        if ($planeId === '') {
            return 'ignored';
        }
        $existing = Task::where('project_id', $project->id)->where('plane_id', $planeId)->first();

        switch ($event) {
            case 'workitem.created':
            case 'workitem.updated':
                $fields = $this->fields($data);
                if ($existing) {
                    $existing->update(array_filter($fields, fn ($v) => $v !== null));
                    $this->tasks->event($existing, 'plane_updated', $existing->status, $existing->status, TaskActor::system(), ['fields' => array_keys(array_filter($fields, fn ($v) => $v !== null))]);
                } elseif (isset($fields['title'])) {
                    $task = $this->tasks->create($project, [
                        'title' => $fields['title'], 'description' => $fields['description'] ?? null, 'priority' => $fields['priority'] ?? 3, 'task_class' => 'coding',
                    ], null, 'plane', ['plane_id' => $planeId, 'plane_state' => $fields['plane_state'] ?? null]);
                    Audit::record('plane.sync', $task, 'allowed', ['event' => $event, 'plane_id' => $planeId], null);
                } else {
                    return 'ignored';
                }

                return 'processed';

            case 'workitem.deleted':
            case 'workitem.archived':
                return $this->remove($event, $planeId, [$project->id]);
        }

        return 'ignored';
    }

    /**
     * Plane sends `data: {}` on delete events, so the work item is found by its id alone, limited to the mapped projects.
     *
     * @param  list<string>  $projectIds
     * @return 'processed'|'ignored'
     */
    public function remove(string $event, string $planeId, array $projectIds): string
    {
        $existing = Task::where('plane_id', $planeId)->whereIn('project_id', $projectIds)->first();
        if (! $existing) {
            return 'ignored';
        }
        if (in_array($existing->status, ['created', 'planned', 'assigned'], true)) {
            $this->tasks->move($existing, 'cancelled', TaskActor::system(), ['reason' => 'plane_'.substr($event, 9)], 'cancelled', 'task.cancel');
        } else {
            // Work already started: Plane removing the item must not pull the rug from a running session.
            $this->tasks->event($existing, 'plane_removed_ignored', $existing->status, $existing->status, TaskActor::system(), ['event' => $event]);
        }

        return 'processed';
    }

    /** @return array{title?: ?string, description?: ?string, priority?: ?int, plane_state?: ?string} */
    private function fields(array $data): array
    {
        $html = $data['description_html'] ?? null;
        $state = $data['state'] ?? null;

        return [
            'title' => isset($data['name']) ? mb_substr(trim((string) $data['name']), 0, 200) : null,
            'description' => $html !== null ? trim(html_entity_decode(strip_tags((string) $html))) : ($data['description_stripped'] ?? null),
            'priority' => isset($data['priority']) ? (self::PRIORITY[strtolower((string) $data['priority'])] ?? 3) : null,
            'plane_state' => is_array($state) ? (isset($state['id']) ? (string) $state['id'] : null) : ($state !== null ? (string) $state : null),
        ];
    }
}
