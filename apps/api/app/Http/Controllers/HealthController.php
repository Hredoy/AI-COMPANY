<?php

namespace App\Http\Controllers;

use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Redis;

class HealthController extends Controller
{
    public function __invoke(): JsonResponse
    {
        $checks = [
            'database' => $this->probe(fn () => DB::select('select 1')),
            'redis' => $this->probe(fn () => Redis::connection()->ping()),
        ];

        return response()->json([
            'status' => in_array(false, $checks, true) ? 'degraded' : 'ok',
            'checks' => $checks,
            'version' => config('app.version', '0.1.0'),
        ]);
    }

    private function probe(callable $fn): bool
    {
        try {
            $fn();
            return true;
        } catch (\Throwable) {
            return false;
        }
    }
}
