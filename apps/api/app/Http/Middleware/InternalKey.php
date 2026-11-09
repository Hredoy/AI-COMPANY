<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/** Service-to-service auth. An unset server key refuses everything. */
class InternalKey
{
    public function handle(Request $request, Closure $next): Response
    {
        $expected = (string) config('agents.internal_key');
        $given = (string) $request->header('X-Internal-Key', '');
        if ($expected === '' || ! hash_equals($expected, $given)) {
            return response()->json(['error' => ['code' => 'unauthenticated', 'message' => 'Internal key required.']], 401);
        }

        return $next($request);
    }
}
