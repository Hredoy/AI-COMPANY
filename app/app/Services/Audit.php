<?php

namespace App\Services;

use App\Models\AuditLog;

class Audit
{
    public static function log(string $action, array $meta = []): void
    {
        AuditLog::create(['workspace_id' => Tenant::id(), 'action' => $action, 'meta' => json_encode($meta)]);
    }
}
