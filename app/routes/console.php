<?php

use App\Models\Run;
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
