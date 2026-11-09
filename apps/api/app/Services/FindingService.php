<?php

namespace App\Services;

use App\Models\Finding;
use App\Models\Task;
use App\Models\User;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

class FindingService
{
    public const BLOCKING = ['critical', 'high'];

    /** @return Finding|null null when an identical open finding already exists */
    public function add(Task $task, array $spec, string $source, ?string $by): ?Finding
    {
        $title = mb_substr(trim((string) $spec['title']), 0, 160);

        return DB::transaction(function () use ($task, $spec, $source, $by, $title) {
            Task::whereKey($task->id)->lockForUpdate()->first();
            $norm = self::normalise($title);
            $dupe = Finding::where('task_id', $task->id)->where('status', 'open')
                ->where('stage', $spec['stage'])->where('severity', $spec['severity'])->pluck('title')
                ->contains(fn ($t) => self::normalise($t) === $norm);
            if ($dupe) {
                return null;
            }

            return Finding::create([
                'task_id' => $task->id, 'stage' => $spec['stage'], 'severity' => $spec['severity'], 'title' => $title,
                'detail' => mb_substr((string) ($spec['detail'] ?? ''), 0, 2000), 'status' => 'open', 'source' => $source, 'reported_by' => $by,
            ]);
        });
    }

    public function markFixed(Finding $finding, User $by): Finding
    {
        return DB::transaction(function () use ($finding, $by) {
            $f = Finding::whereKey($finding->id)->lockForUpdate()->firstOrFail();
            if ($f->status === 'open') {
                $f->update(['status' => 'fixed', 'fixed_at' => now()]);
                Audit::record('finding.fix', $f, 'allowed', [], $by->id);
            }

            return $f;
        });
    }

    /** @throws \InvalidArgumentException */
    public function waive(Finding $finding, string $reason, User $ceo): Finding
    {
        if ($ceo->role !== 'ceo') {
            throw new \InvalidArgumentException('Only the CEO can waive a finding.');
        }
        $reason = trim($reason);
        if ($reason === '' || mb_strlen($reason) > 500) {
            throw new \InvalidArgumentException('A waive reason of 1-500 characters is required.');
        }

        return DB::transaction(function () use ($finding, $reason, $ceo) {
            $f = Finding::whereKey($finding->id)->lockForUpdate()->firstOrFail();
            if ($f->status === 'waived') {
                return $f;
            }
            $f->update(['status' => 'waived', 'waived_by' => $ceo->id, 'waive_reason' => $reason, 'waived_at' => now()]);
            Audit::record('finding.waive', $f, 'allowed', ['reason' => $reason], $ceo->id);

            return $f;
        });
    }

    /** @return Collection<int,Finding> open critical|high findings of the task */
    public function blocking(Task $task): Collection
    {
        return Finding::where('task_id', $task->id)->where('status', 'open')->whereIn('severity', self::BLOCKING)->orderBy('created_at')->get();
    }

    private static function normalise(string $s): string
    {
        return mb_strtolower(trim(preg_replace('/\s+/u', ' ', $s)));
    }
}
