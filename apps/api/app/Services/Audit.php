<?php

namespace App\Services;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class Audit
{
    public static function record(string $action, ?Model $subject = null, string $outcome = 'allowed', array $meta = [], ?string $actorId = null): void
    {
        DB::table('audit_logs')->insert([
            'id' => (string) Str::uuid(),
            'actor_id' => $actorId ?? auth('sanctum')->id(),
            'action' => $action,
            'subject_type' => $subject ? $subject::class : null,
            'subject_id' => $subject?->getKey(),
            'outcome' => $outcome,
            'ip' => request()?->ip(),
            'meta' => $meta ? json_encode($meta) : null,
        ]);
    }

    /** The one audit row for a CEO decision on an approval request of any type. */
    public static function approval(\App\Models\ApprovalRequest $a, string $verb, string $actorId): void
    {
        self::record("approval.$verb", $a, 'allowed', ['type' => $a->type, 'subject_id' => $a->subject_id], $actorId);
    }
}
