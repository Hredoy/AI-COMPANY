<?php

namespace App\Providers;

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
