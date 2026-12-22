<?php

namespace App\Jobs;

use App\Models\Run;
use App\Services\Jarvis;
use App\Services\Tenant;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;
use Illuminate\Support\Facades\DB;

class RecordResult implements ShouldQueue
{
    use Queueable;

    public $tries = 3;

    public function __construct(public int $workspaceId, public int $runId)
    {
        $this->afterCommit();
    }

    public function handle(): void
    {
        Tenant::run($this->workspaceId, fn () => DB::transaction(fn () => Jarvis::record(Run::findOrFail($this->runId))));
    }
}
