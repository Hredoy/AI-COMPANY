<?php

namespace App\Services\Memory;

use App\Models\ApprovalRequest;
use App\Models\Employee;
use App\Models\MemoryRecord;
use App\Models\Project;
use App\Services\Audit;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * Keeps the memory_records index in step with the vault. The files are the source of truth;
 * a CEO edit of a note file is accepted as that note's decision.
 */
class MemoryIndexer
{
    private const KINDS = ['lesson', 'decision', 'outcome'];

    private const SCOPES = ['org', 'project', 'employee'];

    private const STATUSES = ['unreviewed', 'proposed', 'approved', 'rejected'];

    public function __construct(private readonly SecretScanner $scanner) {}

    /** Runs syncAll at most once per memory.sync_ttl_seconds; never throws. */
    public function syncIfStale(): void
    {
        try {
            $ttl = (int) config('memory.sync_ttl_seconds', 10);
            if ($ttl <= 0) {
                $this->syncAll();

                return;
            }
            if (! Cache::add('memory:index:fresh', 1, $ttl)) {
                return;
            }
            Cache::lock('memory:index:sync', 60)->get(fn () => $this->syncAll());
        } catch (\Throwable $e) {
            report($e);
        }
    }

    /** @return array{added:int, updated:int, removed:int, approved_by_edit:int, skipped:array<int,string>} */
    public function syncAll(): array
    {
        $result = ['added' => 0, 'updated' => 0, 'removed' => 0, 'approved_by_edit' => 0, 'skipped' => []];
        $root = (string) config('memory.vault_path');
        if ($root === '' || ! is_dir($root)) {
            report(new \RuntimeException('Memory vault is missing; sync skipped.'));
            $result['refused'] = 'vault_missing';

            return $result;
        }
        $vault = new Vault($root);
        $paths = $vault->files();
        $seen = array_flip($paths);

        foreach ($paths as $path) {
            try {
                $this->syncFile($vault, $path, $result, $seen);
            } catch (\Throwable $e) {
                report($e);
                $result['skipped'][] = $path;
                MemoryRecord::where('path', $path)->update(['broken' => true]);
            }
        }

        $rows = MemoryRecord::all();
        $gone = $rows->filter(fn ($r) => ! isset($seen[$r->path]));
        if ($gone->isNotEmpty() && ($paths === [] || ($rows->count() >= 4 && $gone->count() * 2 > $rows->count()))) {
            report(new \RuntimeException('Memory vault sync refused to delete '.$gone->count().' of '.$rows->count().' indexed notes.'));
            $result['refused'] = 'mass_delete';
            $gone = collect();
        }

        foreach ($gone as $row) {
            try {
                DB::transaction(function () use ($row) {
                    $this->closeRequest($row, 'rejected');
                    $row->delete();
                });
                $result['removed']++;
            } catch (\Throwable $e) {
                report($e);
            }
        }

        return $result;
    }

    private function syncFile(Vault $vault, string $path, array &$result, array $seen): void
    {
        $raw = $vault->read($path);
        $note = $raw === null ? null : NoteFile::parse($raw);
        $row = MemoryRecord::where('path', $path)->first();

        $owner = null;
        if ($note !== null) {
            $owner = $this->resolveOwner($note);
            if ($owner === false) {
                $note = null;
            }
        }
        if ($note === null) {
            $result['skipped'][] = $path;
            $row?->update(['broken' => true]);

            return;
        }

        $hash = hash('sha256', $raw);
        if ($row === null && Str::isUuid($note->id)) {
            // File moved or renamed in Obsidian: same note id, new path.
            $byId = MemoryRecord::find($note->id);
            if ($byId !== null && isset($seen[$byId->path])) {
                // Duplicate id (copied file): the original still exists, leave its row alone.
                $result['skipped'][] = $path;

                return;
            }
            $row = $byId;
        }

        $attrs = [
            'path' => $path,
            'kind' => $note->kind,
            'scope' => $note->scope,
            'scope_id' => $note->scope === 'org' ? null : $note->scopeId,
            'project_id' => $owner['project_id'],
            'employee_id' => $owner['employee_id'],
            'status' => $note->status,
            'title' => $this->scanner->redact($note->title)[0],
            'body' => $this->scanner->redact($note->body)[0],
            'confidence' => max(0, min(100, (int) round($note->confidence * 100))),
            'source_refs' => $note->sourceRefs,
            'created_by' => $note->createdBy === '' ? null : $note->createdBy,
            'content_hash' => $hash,
            'broken' => false,
        ];

        if ($row === null) {
            $new = new MemoryRecord($attrs);
            if (Str::isUuid($note->id)) {
                $new->id = $note->id;
            }
            $new->save();
            $result['added']++;

            return;
        }

        if (trim((string) $row->content_hash) === $hash && ! $row->broken && $row->path === $path) {
            return;
        }

        DB::transaction(function () use ($row, $attrs, $note, &$result) {
            $decision = null;
            $statusChanged = $row->status !== $note->status;
            $scopeChanged = $row->scope !== $note->scope || ($row->scope_id ?? null) !== $attrs['scope_id'];
            if (($statusChanged && in_array($note->status, ['approved', 'rejected'], true)) || ($scopeChanged && $note->status !== 'rejected')) {
                $decision = $note->status === 'rejected' ? 'rejected' : 'approved';
            }

            // A scope change is the CEO's approval: a still-proposed note becomes approved in the index only.
            if ($decision === 'approved' && $note->status === 'proposed') {
                $attrs['status'] = 'approved';
            }
            // Stale `proposed` left in the file by a scope-only approval must not demote an approved row.
            if ($row->status === 'approved' && $note->status === 'proposed') {
                $attrs['status'] = 'approved';
            }
            $row->fill($attrs)->save();

            if ($decision !== null) {
                $this->closeRequest($row, $decision);
                Audit::record(
                    $decision === 'approved' ? 'memory.approve.file_edit' : 'memory.reject.file_edit',
                    $row,
                    $decision === 'approved' ? 'allowed' : 'denied',
                    ['path' => $row->path, 'status' => $note->status, 'scope' => $note->scope],
                    null,
                );
                $result['approved_by_edit']++;
            }
            $result['updated']++;
        });
    }

    /**
     * @return array{project_id:?string, employee_id:?string}|false false when the file is invalid or its owner is unknown
     */
    private function resolveOwner(NoteFile $n): array|false
    {
        if (! in_array($n->kind, self::KINDS, true) || ! in_array($n->scope, self::SCOPES, true) || ! in_array($n->status, self::STATUSES, true)) {
            return false;
        }
        if ($n->scope === 'org') {
            return ['project_id' => null, 'employee_id' => null];
        }
        if ($n->scopeId === null) {
            return false;
        }
        if ($n->scope === 'project') {
            $id = Project::where('key', $n->scopeId)->value('id');

            return $id ? ['project_id' => $id, 'employee_id' => null] : false;
        }
        $id = Employee::where('employee_id', $n->scopeId)->value('id');

        return $id ? ['project_id' => null, 'employee_id' => $id] : false;
    }

    private function closeRequest(MemoryRecord $row, string $decision): void
    {
        if (! $row->approval_request_id) {
            return;
        }
        ApprovalRequest::where('id', $row->approval_request_id)
            ->where('type', 'memory_note')
            ->where('status', 'pending')
            ->update(['status' => $decision, 'decided_at' => now()]);
    }
}
