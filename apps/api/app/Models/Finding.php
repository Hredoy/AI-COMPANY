<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;

class Finding extends Model
{
    use HasUuids;

    protected $guarded = [];

    protected $casts = ['fixed_at' => 'datetime', 'waived_at' => 'datetime'];

    public function toApi(): array
    {
        return [
            'id' => $this->id, 'task_id' => $this->task_id, 'stage' => $this->stage, 'severity' => $this->severity,
            'title' => $this->title, 'detail' => $this->detail, 'status' => $this->status, 'source' => $this->source,
            'reported_by' => $this->reported_by, 'waive_reason' => $this->waive_reason,
            'created_at' => $this->created_at, 'fixed_at' => $this->fixed_at, 'fixed_by' => $this->fixed_by, 'waived_at' => $this->waived_at,
        ];
    }
}
