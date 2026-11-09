<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class Workstation extends Model
{
    use HasUuids;

    protected $table = 'office_workstations';

    protected $guarded = [];

    protected $casts = ['position' => 'array'];

    public function room(): BelongsTo
    {
        return $this->belongsTo(OfficeRoom::class, 'room_id');
    }
}
