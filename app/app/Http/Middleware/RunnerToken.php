<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;

class RunnerToken
{
    public function handle(Request $request, Closure $next)
    {
        $expected = (string) config('app.runner_token');
        abort_unless($expected !== '' && hash_equals($expected, (string) $request->bearerToken()), 401);

        return $next($request);
    }
}
