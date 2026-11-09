<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class OfficeRoom extends Model
{
    use HasUuids;

    protected $guarded = [];

    protected $casts = ['bounds' => 'array'];

    public function workstations(): HasMany
    {
        return $this->hasMany(Workstation::class, 'room_id')->orderBy('slot');
    }

    public function department(): BelongsTo
    {
        return $this->belongsTo(Department::class);
    }
}
