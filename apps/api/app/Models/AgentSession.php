<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class AgentSession extends Model
{
    use HasUuids;

    protected $guarded = [];

    protected $casts = ['lease_expires_at' => 'datetime', 'last_heartbeat_at' => 'datetime', 'started_at' => 'datetime', 'ended_at' => 'datetime'];

    public function recoveryEvents(): \Illuminate\Database\Eloquent\Relations\HasMany
    {
        return $this->hasMany(ExecutionRecoveryEvent::class, 'session_id');
    }

    public function employee(): BelongsTo
    {
        return $this->belongsTo(Employee::class);
    }

    public function project(): BelongsTo
    {
        return $this->belongsTo(Project::class);
    }
}
