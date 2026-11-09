<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;

class ProjectBudget extends Model
{
    use HasUuids;

    protected $guarded = [];

    protected $casts = ['pause_on_exceed' => 'boolean', 'alert_sent' => 'boolean'];
}
