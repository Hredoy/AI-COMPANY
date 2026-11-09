<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;

class EmployeeTemplate extends Model
{
    use HasUuids;

    protected $guarded = [];

    protected $casts = ['default_skills' => 'array', 'default_tools' => 'array', 'kpis' => 'array'];
}
