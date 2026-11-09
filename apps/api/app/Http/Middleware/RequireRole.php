<?php

namespace App\Http\Middleware;

use App\Services\Audit;
use Closure;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Http\Request;

class RequireRole
{
    public function handle(Request $request, Closure $next, string ...$roles)
    {
        $user = $request->user();
        if (! $user || ! in_array($user->role, $roles, true)) {
            Audit::record('authorize.denied', null, 'denied', ['path' => $request->path(), 'method' => $request->method(), 'required' => $roles], $user?->id);
            throw new AuthorizationException();
        }

        return $next($request);
    }
}
