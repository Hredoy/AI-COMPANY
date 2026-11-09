<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;

class MeetingReport extends Model
{
    use HasUuids;

    protected $guarded = [];

    protected $casts = ['decisions' => 'array', 'action_items' => 'array', 'lessons' => 'array', 'created_task_ids' => 'array', 'decided_at' => 'datetime'];

    public function toApi(): array
    {
        return [
            'id' => $this->id, 'meeting_id' => $this->meeting_id, 'status' => $this->status, 'summary' => $this->summary,
            'decisions' => $this->decisions ?? [], 'lessons' => $this->lessons ?? [], 'action_items' => $this->action_items ?? [], 'raw' => $this->raw, 'source' => $this->source,
            'decided_by' => $this->decided_by, 'decided_at' => $this->decided_at, 'created_task_ids' => $this->created_task_ids ?? [],
        ];
    }
}
