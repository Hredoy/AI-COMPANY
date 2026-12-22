<?php

namespace App\Jobs;

use App\Models\Run;
use App\Models\Task;
use App\Services\Gateway;
use App\Services\Growth;
use App\Services\Team;
use App\Services\Jarvis;
use App\Services\Tenant;
use App\Services\Specialists;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;
use Illuminate\Support\Facades\DB;

class RecordResult implements ShouldQueue
{
    use Queueable;

    public $tries = 3;

    // Sandbox actions run here. retry_after in compose.yaml must stay above this.
    public $timeout = 300;

    public function __construct(public int $workspaceId, public int $runId)
    {
        $this->afterCommit();
    }

    public function handle(): void
    {
        Tenant::run($this->workspaceId, function () {
            $run = Run::findOrFail($this->runId);
            $team = in_array($run->kind, ['plan', 'step', 'review'], true);
            $growth = in_array($run->kind, ['nightly', 'weekly', 'eval'], true);
            DB::transaction(function () use ($run, $team, $growth) {
                // A retry after the recording committed must not record twice.
                if (Run::lockForUpdate()->findOrFail($run->id)->recorded_at) {
                    return;
                }
                match (true) {
                    $team => Team::record($run, Task::findOrFail($run->task_id)),
                    $growth => Growth::record($run, Task::findOrFail($run->task_id)),
                    $run->kind === 'specialist' => Specialists::record($run, Task::findOrFail($run->task_id)),
                    $run->kind === 'computer' => null, // the helper reads the proposal from the run
                    default => Jarvis::record($run),
                };
                $run->update(['recorded_at' => now()]);
            });
            Gateway::runQueued($run->task_id);
            if ($team) {
                DB::transaction(fn () => Team::advance($run->fresh()));
            }
        });
    }
}
