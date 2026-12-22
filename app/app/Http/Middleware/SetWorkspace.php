<?php

namespace App\Http\Middleware;

use App\Services\Tenant;
use Closure;
use Illuminate\Http\Request;

class SetWorkspace
{
    public function handle(Request $request, Closure $next)
    {
        return Tenant::run($request->user()->workspace_id, fn () => $next($request));
    }
}
