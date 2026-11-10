<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;

/** A file attached to a task or a meeting. The stored name is random and never shown; the original name is display-only. */
class Attachment extends Model
{
    use HasUuids;

    protected $guarded = [];

    /** Path on the private disk. */
    public function path(): string
    {
        return "attachments/{$this->attachable_type}/{$this->attachable_id}/{$this->stored_name}";
    }

    /** @return array<string,mixed> */
    public function toApi(): array
    {
        return [
            'id' => $this->id, 'target_type' => $this->attachable_type, 'target_id' => $this->attachable_id,
            'name' => $this->original_name, 'kind' => $this->kind, 'mime' => $this->mime, 'bytes' => (int) $this->bytes,
            'uploaded_by' => $this->uploaded_by, 'created_at' => $this->created_at,
        ];
    }
}
