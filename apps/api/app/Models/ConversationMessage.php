<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;

class ConversationMessage extends Model
{
    use HasUuids;

    public $timestamps = false;

    protected $guarded = [];

    public function toApi(): array
    {
        return [
            'id' => $this->id, 'seq' => (int) $this->seq, 'author_type' => $this->author_type, 'author_id' => $this->author_id,
            'body' => $this->body, 'source' => $this->source, 'status' => $this->status, 'error' => $this->error,
            'cost_cents' => (int) $this->cost_cents, 'created_at' => $this->created_at,
        ];
    }
}
