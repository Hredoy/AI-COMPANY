<?php

namespace App\Services;

use App\Jobs\RecordResult;
use App\Models\Run;
use App\Models\RunProfile;
use App\Models\Task;
use App\Models\Workspace;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Cache;

class RunQueue
{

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

    /** The daily cap on Codex runs, or null for none. Emon removed it on 2026-12-22. */
    public static function dailyCap(): ?int
    {
        return (int) config('app.codex_daily_cap') ?: null;
    }

    public static function capReached(): bool
    {
        return self::dailyCap() !== null && self::codexToday() >= self::dailyCap();
    }

    public static function codexToday(): int
    {
        return Run::where('provider', 'codex')
            ->where('started_at', '>=', now(config('app.local_timezone'))->startOfDay()->utc())->count();
    }

    /** Explain the current queue without changing or resuming any work. */
    public static function health(Workspace $workspace): array
    {
        $seen = Cache::get('runner:last-seen');
        $online = is_numeric($seen) && now()->timestamp - (int) $seen <= 15;
        $queued = Run::where('status', 'queued')->count();
        $blockedCodex = $workspace->paused_reason || self::capReached();
        $eligible = Run::where('status', 'queued')
            ->when($blockedCodex, fn ($q) => $q->where('provider', '!=', 'codex'))->exists();

        $busy = false;
        $stale = false;
        if ($eligible) {
            Tenant::eachWorkspace(function () use (&$busy, &$stale) {
                if (Run::where('status', 'running')->exists()) {
                    $busy = true;
                    $stale = $stale || Run::where('status', 'running')
                        ->where('heartbeat_at', '<', now()->subMinutes(2))->exists();
                }
            });
        }

        [$reason, $detail] = match (true) {
            $queued === 0 => ['idle', 'No queued runs in this workspace.'],
            (bool) $workspace->killed => ['stopped', 'The kill switch is on. Release it when you are ready.'],
            ! $eligible && (bool) $workspace->paused_reason => ['paused', $workspace->paused_reason],
            ! $eligible => ['daily_limit', 'The daily Codex run cap has been reached.'],
            ! $online => ['runner_unresponsive', 'No recent runner heartbeat. Check the runner and web container logs.'],
            $busy && $stale => ['stale_run', 'A running job has a stale heartbeat. Check the scheduler and runner logs.'],
            $busy => ['busy', 'Another run is using the single execution slot.'],
            default => ['ready', 'A queued run is eligible for the runner.'],
        };

        return [
            'queued' => $queued, 'runner_online' => $online,
            'runner_last_seen' => is_numeric($seen) ? date(DATE_ATOM, (int) $seen) : null,
            'reason' => $reason, 'detail' => $detail,
        ];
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
                $codexBlocked = $workspace->paused_reason || self::capReached();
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
                    'image' => $run->kind === 'computer' ? Cache::get("computer:image:{$run->id}") : null,
                    'model' => ($run->kind === 'intake' || (json_decode((string) $run->meta, true)['model'] ?? null) === 'chat') && $run->provider === 'codex' ? (config('app.codex_chat_model') ?: null) : null,
                    'schema' => match ($run->kind) {
                        'intake' => Jarvis::schema(),
                        'computer' => Computer::schema(),
                        'plan', 'step', 'review' => Team::schema($run->kind, Task::find($run->task_id)?->team),
                        'specialist' => Team::schema('step'),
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
