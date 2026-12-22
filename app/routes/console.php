<?php

use App\Models\Run;
use App\Services\Growth;
use App\Services\RunQueue;
use App\Services\Tenant;
use Illuminate\Support\Facades\Schedule;

// A run whose runner went quiet would block the queue for ever.
Schedule::call(function () {
    Tenant::eachWorkspace(function () {
        Run::where('status', 'running')->where('heartbeat_at', '<', now()->subMinutes(2))->get()
            ->each(fn (Run $run) => RunQueue::finish($run, ['ok' => false, 'error' => 'The runner stopped responding.']));
    });
})->name('reap-stale-runs')->everyMinute();

// Hourly, so a job missed while the PC was off runs when it is next on.
Schedule::call(function () {
    Tenant::eachWorkspace(function ($workspace) {
        foreach (['nightly', 'weekly'] as $kind) {
            if (! $workspace->killed && ! $workspace->paused_reason && Growth::due($kind)) {
                Growth::start($kind);
            }
        }
    });
})->name('growth-jobs')->hourly();
