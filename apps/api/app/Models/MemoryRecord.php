<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;

class MemoryRecord extends Model
{
    use HasUuids;

    protected $guarded = [];

    protected $casts = ['source_refs' => 'array', 'broken' => 'boolean', 'confidence' => 'integer'];

    // The generated tsvector is database-only.
    protected $hidden = ['search'];
}
