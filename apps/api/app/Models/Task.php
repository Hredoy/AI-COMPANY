<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class Task extends Model
{
    use HasUuids;

    protected $guarded = [];

    public function project(): BelongsTo
    {
        return $this->belongsTo(Project::class);
    }

    public function assignee(): BelongsTo
    {
        return $this->belongsTo(Employee::class, 'assignee_employee_id');
    }

    public function findings(): \Illuminate\Database\Eloquent\Relations\HasMany
    {
        return $this->hasMany(Finding::class);
    }

    /** Why the current assignment was made (auto-assign explains itself; explicit picks have none). */
    public function currentAssignmentReason(): ?string
    {
        if (array_key_exists('assignment_reason', $this->attributes)) {
            return $this->attributes['assignment_reason'];
        }

        return TaskAssignment::where('task_id', $this->id)->whereNull('released_at')->value('reason');
    }

    /** API shape. Never exposes fingerprints or internals. */
    public function toApi(): array
    {
        return [
            'id' => $this->id, 'project_id' => $this->project_id, 'project_key' => $this->project?->key, 'origin' => $this->origin,
            'plane_id' => $this->plane_id, 'title' => $this->title, 'description' => $this->description, 'task_class' => $this->task_class,
            'status' => $this->status, 'priority' => (int) $this->priority, 'plan' => $this->plan,
            'assignee' => $this->assignee?->employee_id, 'assignment_source' => $this->assignment_source, 'assignment_reason' => $this->currentAssignmentReason(),
            'last_failure' => $this->last_failure, 'created_at' => $this->created_at, 'updated_at' => $this->updated_at,
        ];
    }
}
