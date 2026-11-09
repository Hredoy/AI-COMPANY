<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;

class ProjectEnvironment extends Model
{
    use HasUuids;

    protected $guarded = [];

    protected $casts = ['requires_approval' => 'boolean'];
}
