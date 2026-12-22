<?php

namespace App\Http\Middleware;

use App\Services\Computer;
use Closure;
use Illuminate\Http\Request;

class HelperToken
{
    public function handle(Request $request, Closure $next)
    {
        $expected = (string) config('app.helper_token');
        abort_unless($expected !== '' && hash_equals($expected, (string) $request->bearerToken()), 401);

        Computer::seen();

        return $next($request);
    }
}
