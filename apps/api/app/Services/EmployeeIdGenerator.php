<?php

namespace App\Services;

use Illuminate\Support\Facades\DB;

class EmployeeIdGenerator
{
    /**
     * Next id like BE-005. MUST run inside the transaction that inserts the employee:
     * the per-prefix advisory lock is held until that transaction ends.
     */
    public static function next(string $prefix): string
    {
        self::guard(DB::transactionLevel());
        $prefix = strtoupper($prefix);
        DB::select('select pg_advisory_xact_lock(hashtext(?))', ["employee-id:$prefix"]);
        $max = DB::table('employees')->where('employee_id', 'like', $prefix.'-%')
            ->selectRaw("coalesce(max(substring(employee_id from '[0-9]+$')::int), 0) as m")->value('m');

        return sprintf('%s-%03d', $prefix, $max + 1);
    }

    public static function guard(int $transactionLevel): void
    {
        if ($transactionLevel < 1) {
            throw new \LogicException('EmployeeIdGenerator::next must be called inside a database transaction.');
        }
    }
}
