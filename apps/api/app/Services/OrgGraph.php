<?php

namespace App\Services;

use App\Models\Employee;
use Illuminate\Validation\ValidationException;

class OrgGraph
{
    /** Reject a manager assignment that would make an employee (transitively) their own manager. */
    public static function assertNoCycle(string $employeeId, ?string $managerId): void
    {
        $cursor = $managerId;
        $seen = [];
        while ($cursor !== null) {
            if ($cursor === $employeeId || isset($seen[$cursor])) {
                throw ValidationException::withMessages(['manager_id' => 'This reporting line would create a cycle.']);
            }
            $seen[$cursor] = true;
            $cursor = Employee::whereKey($cursor)->value('manager_id');
        }
    }
}
