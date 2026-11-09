<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class MeetingMessage extends Model
{
    use HasUuids;

    public $timestamps = false;

    protected $guarded = [];

    public function employee(): BelongsTo
    {
        return $this->belongsTo(Employee::class);
    }

    public function toApi(): array
    {
        return [
            'id' => $this->id, 'seq' => (int) $this->seq, 'kind' => $this->kind, 'round' => $this->round, 'employee_id' => $this->employee->employee_id,
            'body' => $this->body, 'source' => $this->source, 'status' => $this->status, 'error' => $this->error,
            'cost_cents' => (int) $this->cost_cents, 'created_at' => $this->created_at,
        ];
    }
}
