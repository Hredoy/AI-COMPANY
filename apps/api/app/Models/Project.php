<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\HasOne;

class Project extends Model
{
    use HasUuids;

    protected $guarded = [];

    protected $casts = ['deadline' => 'date:Y-m-d'];

    public function repositories(): HasMany
    {
        return $this->hasMany(ProjectRepository::class);
    }

    public function environments(): HasMany
    {
        return $this->hasMany(ProjectEnvironment::class);
    }

    public function budget(): HasOne
    {
        return $this->hasOne(ProjectBudget::class);
    }
}
