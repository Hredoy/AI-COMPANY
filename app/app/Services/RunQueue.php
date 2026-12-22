<?php

namespace App\Services;

use App\Jobs\RecordResult;
use App\Models\Run;
use App\Models\RunProfile;
use App\Models\Task;
use App\Models\Workspace;
use Illuminate\Support\Facades\DB;

class RunQueue
{
    public const DAILY_CODEX_CAP = 20;

    private const LIMIT_ERROR = '/usage limit|rate limit|too many requests|\b429\b|quota/i';

    public static function add(Task $task, RunProfile $profile, string $kind, string $prompt, ?array $meta = null): Run
    {
        $task->update(['status' => 'queued']);
        Audit::log('run.queued', ['task' => $task->id, 'profile' => $profile->name]);

        return Run::create([
            'workspace_id' => $task->workspace_id, 'task_id' => $task->id, 'kind' => $kind,
            'provider' => $profile->provider, 'profile' => $profile->name, 'prompt' => $prompt,
            'meta' => $meta === null ? null : json_encode($meta),
        ]);
    }

    public static function codexToday(): int
    {
        return Run::where('provider', 'codex')
            ->where('started_at', '>=', now(config('app.local_timezone'))->startOfDay()->utc())->count();
    }

    /** Hands the oldest queued run to the runner. One run at a time across everything. */
    public static function claim(): ?array
    {
        return DB::transaction(function () {
            // Serialises concurrent claims.
            DB::select('select pg_advisory_xact_lock(1)');

            $busy = false;
            Tenant::eachWorkspace(function () use (&$busy) {
                $busy = $busy || Run::where('status', 'running')->exists();
            });
            if ($busy) {
                return null;
            }

            $claimed = null;
            Tenant::eachWorkspace(function (Workspace $workspace) use (&$claimed) {
                if ($claimed || $workspace->killed) {
                    return;
                }
                $codexBlocked = $workspace->paused_reason || self::codexToday() >= self::DAILY_CODEX_CAP;
                $run = Run::where('status', 'queued')
                    ->when($codexBlocked, fn ($q) => $q->where('provider', '!=', 'codex'))
                    ->orderBy('id')->first();
                if (! $run) {
                    return;
                }
                $run->update(['status' => 'running', 'started_at' => now(), 'heartbeat_at' => now()]);
                Task::whereKey($run->task_id)->update(['status' => 'running']);
                $claimed = [
                    'workspace' => $workspace->id, 'id' => $run->id, 'provider' => $run->provider,
                    'profile' => $run->profile, 'prompt' => $run->prompt,
                    'schema' => match ($run->kind) {
                        'intake' => Jarvis::schema(),
                        'plan', 'step', 'review' => Team::schema($run->kind),
                        'nightly', 'weekly', 'eval' => Growth::schema($run->kind),
                        default => null,
                    },
                ];
            });

            return $claimed;
        });
    }

    public static function finish(Run $run, array $data): void
    {
        if ($run->status !== 'running') {
            return;
        }
        $status = $run->stop_requested ? 'stopped' : ($data['ok'] ? 'done' : 'failed');
        $run->update([
            'status' => $status,
            'output' => $data['output'] ?? null,
            'error' => $data['error'] ?? null,
            'tokens_in' => $data['tokens_in'] ?? null,
            'tokens_out' => $data['tokens_out'] ?? null,
            'finished_at' => now(),
        ]);
        if ($status === 'failed' && preg_match(self::LIMIT_ERROR, (string) $run->error) && $run->provider === 'codex') {
            Workspace::whereKey($run->workspace_id)->update(['paused_reason' => 'Codex reported a usage limit.']);
        }
        Audit::log('run.'.$status, ['run' => $run->id]);
        RecordResult::dispatch($run->workspace_id, $run->id);
    }
}
