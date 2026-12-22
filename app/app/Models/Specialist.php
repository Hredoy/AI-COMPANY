<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;

class Specialist extends Model
{
    protected $guarded = [];

    /** Only these may appear in a prompt or be delegated to. */
    public function scopeApproved(Builder $query): void
    {
        $query->where(fn ($q) => $q->where('created_by', 'builtin')->orWhereNotNull('approved_at'));
    }

    public function usable(): bool
    {
        return $this->created_by === 'builtin' || $this->approved_at !== null;
    }

    /** Ties an approval to the exact text that was on screen. */
    public function hash(): string
    {
        return hash('sha256', json_encode([$this->name, $this->purpose, $this->instructions]));
    }
}
