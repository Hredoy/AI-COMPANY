<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class Meeting extends Model
{
    use HasUuids;

    protected $guarded = [];

    protected $casts = ['started_at' => 'datetime', 'ended_at' => 'datetime'];

    public function project(): BelongsTo
    {
        return $this->belongsTo(Project::class);
    }

    public function participants(): HasMany
    {
        return $this->hasMany(MeetingParticipant::class)->orderBy('position');
    }

    public function messages(): HasMany
    {
        return $this->hasMany(MeetingMessage::class)->orderBy('seq');
    }

    public function totalTurns(): int
    {
        return (int) $this->rounds * $this->participants()->count();
    }

    public function toApi(bool $withMessages = false): array
    {
        $parts = $this->participants()->with('employee:id,employee_id,name,role')->get();
        $n = $parts->count();
        $next = $this->status === 'running' && $n > 0 && $this->current_turn < $this->rounds * $n ? $parts[$this->current_turn % $n]->employee->employee_id : null;
        $out = [
            'id' => $this->id, 'project_id' => $this->project_id, 'project_key' => $this->project()->value('key'), 'title' => $this->title,
            'goal' => $this->goal, 'rounds' => (int) $this->rounds, 'status' => $this->status, 'current_turn' => (int) $this->current_turn,
            'total_turns' => (int) $this->rounds * $n, 'last_error' => $this->last_error, 'next_speaker' => $next,
            'participants' => $parts->map(fn ($p) => ['employee_id' => $p->employee->employee_id, 'name' => $p->employee->name, 'role' => $p->employee->role, 'position' => (int) $p->position])->all(),
            'created_at' => $this->created_at, 'started_at' => $this->started_at, 'ended_at' => $this->ended_at,
        ];
        if ($withMessages) {
            $out['messages'] = $this->messages()->with('employee:id,employee_id')->get()->map->toApi()->all();
        }

        return $out;
    }
}
