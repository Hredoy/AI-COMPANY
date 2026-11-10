<?php

namespace App\Providers;

use App\Services\Chat\EmployeeResponder;
use App\Services\Chat\ScriptedResponder;
use App\Services\Chat\WorkerTurnResponder;
use App\Services\GitHub\GitHubClient;
use App\Services\GitHub\HttpGitHubClient;
use App\Services\GitHub\NullGitHubClient;
use App\Services\Plane\HttpPlaneClient;
use App\Services\Plane\NullPlaneClient;
use App\Services\Plane\PlaneClient;
use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\ServiceProvider;

class AppServiceProvider extends ServiceProvider
{
    /**
     * Register any application services.
     */
    public function register(): void
    {
        // Plane is optional: without a base URL and key every call is a no-op and local work is never blocked.
        $this->app->bind(PlaneClient::class, fn () => config('plane.base_url') && config('plane.api_key')
            ? new HttpPlaneClient((string) config('plane.base_url'), (string) config('plane.workspace_slug'), (string) config('plane.api_key'))
            : new NullPlaneClient());

        // GitHub is optional: without a token every call throws GitHubUnavailable.
        $this->app->bind(GitHubClient::class, fn () => config('github.token')
            ? new HttpGitHubClient((string) config('github.api_url'), (string) config('github.token'))
            : new NullGitHubClient());

        // Employee replies: real model turns through the worker-manager, or clearly labelled scripted ones (tests, demo).
        $this->app->bind(EmployeeResponder::class, fn ($app) => config('chat.responder') === 'scripted'
            ? $app->make(ScriptedResponder::class)
            : $app->make(WorkerTurnResponder::class));
    }

    /**
     * Bootstrap any application services.
     */
    public function boot(): void
    {
        RateLimiter::for('login', fn (Request $r) => [
            Limit::perMinute(5)->by('login-email:'.strtolower((string) $r->input('email')).'|'.$r->ip()),
            Limit::perMinute(20)->by('login-ip:'.$r->ip()),
        ]);
    }
}
