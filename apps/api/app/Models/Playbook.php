<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;

/** A saved, ordered list of task blueprints. Instantiating one only creates ordinary tasks in the `created` state. */
class Playbook extends Model
{
    use HasUuids;

    protected $guarded = [];

    protected $casts = ['steps' => 'array'];

    public function toApi(): array
    {
        return ['id' => $this->id, 'name' => $this->name, 'description' => $this->description, 'steps' => $this->steps, 'created_at' => $this->created_at];
    }
}
