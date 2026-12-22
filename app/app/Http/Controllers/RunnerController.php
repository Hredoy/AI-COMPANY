<?php

namespace App\Http\Controllers;

use App\Models\Run;
use App\Models\RunEvent;
use App\Models\Workspace;
use App\Services\RunQueue;
use App\Services\Tenant;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Cache;

class RunnerController extends Controller
{
    public function claim()
    {
        $job = RunQueue::claim();
        Cache::put('runner:last-seen', now()->timestamp, 120);

        return $job ? response()->json($job) : response()->noContent();
    }

    /** Also the heartbeat: the reply tells the runner whether to stop. */
    public function events(Request $request, int $workspace, int $run)
    {
        Cache::put('runner:last-seen', now()->timestamp, 120);
        $data = $request->validate(['lines' => ['present', 'array', 'max:500'], 'lines.*' => ['nullable', 'string']]);

        return Tenant::run($workspace, function () use ($data, $workspace, $run) {
            $run = Run::findOrFail($run);
            if ($run->status !== 'running') {
                return ['stop' => true];
            }
            foreach ($data['lines'] as $line) {
                RunEvent::create(['workspace_id' => $workspace, 'run_id' => $run->id, 'line' => mb_substr((string) $line, 0, 4000)]);
            }
            $run->update(['heartbeat_at' => now()]);

            return ['stop' => $run->stop_requested || Workspace::findOrFail($workspace)->killed];
        });
    }

    public function finish(Request $request, int $workspace, int $run)
    {
        $data = $request->validate([
            'ok' => ['required', 'boolean'], 'stopped' => ['boolean'],
            'output' => ['nullable', 'string'], 'error' => ['nullable', 'string'],
            'tokens_in' => ['nullable', 'integer'], 'tokens_out' => ['nullable', 'integer'],
        ]);

        return Tenant::run($workspace, fn () => DB::transaction(function () use ($data, $run) {
            $run = Run::lockForUpdate()->findOrFail($run);
            if ($data['stopped'] ?? false) {
                $run->stop_requested = true;
            }
            RunQueue::finish($run, $data);

            return ['ok' => true];
        }));
    }
}
