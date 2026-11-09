<?php

namespace App\Services\Memory;

use App\Models\ApprovalRequest;
use App\Models\Employee;
use App\Models\MemoryRecord;
use App\Models\Project;
use App\Services\Audit;
use Illuminate\Contracts\Cache\LockTimeoutException;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * Keeps the memory_records index in step with the vault. The files are the source of truth;
 * a CEO edit of a note file is accepted as that note's decision.
 *
 * Every writer of vault + index (sync, capture, an approval decision, memory:reindex) runs under the one
 * `memory:index:sync` lock, so a capture can never land between a sync's file listing and its row scan.
 */
class MemoryIndexer
{
    private const KINDS = ['lesson', 'decision', 'outcome'];

    private const SCOPES = ['org', 'project', 'employee'];

    private const STATUSES = ['unreviewed', 'proposed', 'approved', 'rejected'];

    public const LOCK = 'memory:index:sync';

    public function __construct(private readonly SecretScanner $scanner) {}

    /**
     * Runs $fn holding the vault/index lock, waiting up to memory.lock_wait_seconds for it. Not re-entrant:
     * $fn must not take the lock again.
     *
     * @template T
     *
     * @param  callable(): T  $fn
     * @return T
     *
     * @throws LockTimeoutException when a sync or another writer holds the lock longer than the wait
     */
    public static function locked(callable $fn): mixed
    {
        return Cache::lock(self::LOCK, 60)->block(max(0, (int) config('memory.lock_wait_seconds', 5)), $fn);
    }

    /** Runs syncAll at most once per memory.sync_ttl_seconds; skips when another writer holds the lock; never throws. */
    public function syncIfStale(): void
    {
        try {
            $ttl = (int) config('memory.sync_ttl_seconds', 10);
            if ($ttl > 0 && ! Cache::add('memory:index:fresh', 1, $ttl)) {
                return;
            }
            Cache::lock(self::LOCK, 60)->get(fn () => $this->syncAll());
        } catch (\Throwable $e) {
            report($e);
        }
    }

    /** @return array<int, string> vault-relative paths of every note file (a seam for tests) */
    protected function listFiles(Vault $vault): array
    {
        return $vault->files();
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
        // Rows that exist before the listing. A row created from here on belongs to a writer that finished after the
        // listing, so it is never treated as gone. (An id snapshot instead of a created_at >= start comparison:
        // timestamps have whole-second precision.)
        $before = array_flip(MemoryRecord::pluck('id')->all());
        $vault = new Vault($root);
        $paths = $this->listFiles($vault);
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
        $gone = $rows->filter(fn ($r) => ! isset($seen[$r->path]) && isset($before[$r->id]) && $this->fileMissing($vault, $r));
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

    /** Re-checked at delete time: a file written after the listing must not cost its row. */
    private function fileMissing(Vault $vault, MemoryRecord $row): bool
    {
        try {
            return $vault->read($row->path) === null;
        } catch (\InvalidArgumentException) {
            return true; // a path that cannot name a vault file has no file
        }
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

        [$title, $titleHits] = $this->scanner->redact($note->title);
        [$body, $bodyHits] = $this->scanner->redact($note->body);
        $redacted = $titleHits + $bodyHits;

        $attrs = [
            'path' => $path,
            'kind' => $note->kind,
            'scope' => $note->scope,
            'scope_id' => $note->scope === 'org' ? null : $note->scopeId,
            'project_id' => $owner['project_id'],
            'employee_id' => $owner['employee_id'],
            'status' => $note->status,
            'title' => $title,
            'body' => $body,
            'confidence' => max(0, min(100, (int) round($note->confidence * 100))),
            'source_refs' => $note->sourceRefs,
            'created_by' => $note->createdBy === '' ? null : $note->createdBy,
            'content_hash' => $hash,
            'broken' => false,
        ];

        if ($row === null) {
            DB::transaction(function () use ($attrs, $note, $path, $redacted) {
                $new = new MemoryRecord($attrs);
                if (Str::isUuid($note->id)) {
                    $new->id = $note->id;
                }
                $new->save();
                if ($new->status === 'proposed') {
                    $this->linkRequest($new);
                }
                // Anything that can write the vault can add a note: every file-born note leaves a trace.
                Audit::record('memory.note.added_by_file', $new, 'allowed', ['path' => $path, 'status' => $new->status, 'scope' => $new->scope], null);
                $this->auditRedaction($new, $path, $redacted);
            });
            $result['added']++;

            return;
        }

        if (trim((string) $row->content_hash) === $hash && ! $row->broken && $row->path === $path) {
            return;
        }

        DB::transaction(function () use ($row, $attrs, $note, $vault, $path, $raw, $redacted, &$result) {
            $decision = null;
            $statusChanged = $row->status !== $note->status;
            $scopeChanged = $row->scope !== $note->scope || ($row->scope_id ?? null) !== $attrs['scope_id'];
            if (($statusChanged && in_array($note->status, ['approved', 'rejected'], true)) || ($scopeChanged && $note->status !== 'rejected')) {
                $decision = $note->status === 'rejected' ? 'rejected' : 'approved';
            }

            // A scope change is the CEO's approval of a still-proposed note. The decision is written back to the file
            // so the vault alone can rebuild the index: the one deliberate exception to "the indexer never rewrites
            // a CEO file", and it changes only the `status:` line.
            if ($decision === 'approved' && $note->status === 'proposed') {
                $attrs['status'] = 'approved';
                $newHash = $this->writeBackStatus($vault, $path, $raw, 'approved');
                if ($newHash !== null) {
                    $attrs['content_hash'] = $newHash;
                }
            }
            // Stale `proposed` left in the file by a scope-only approval must not demote an approved row.
            if ($row->status === 'approved' && $note->status === 'proposed') {
                $attrs['status'] = 'approved';
            }
            $row->fill($attrs)->save();
            $this->auditRedaction($row, $path, $redacted);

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

    /** Flips the file's status line in place; returns the new content hash, or null when the file was left alone. */
    private function writeBackStatus(Vault $vault, string $path, string $raw, string $status): ?string
    {
        $text = NoteFile::withStatus($raw, $status);
        if ($text === null) {
            return null;
        }
        try {
            if ($vault->read($path) !== $raw) {
                return null; // edited again meanwhile: the next sync takes that edit in
            }
            $vault->writeRaw($path, $text);
        } catch (\Throwable $e) {
            report($e); // the index still records the approval; an approved row ignores a stale `proposed` file

            return null;
        }

        return hash('sha256', $text);
    }

    /** A proposed note added from a file must be decidable in the UI: re-link its pending request or open one. */
    private function linkRequest(MemoryRecord $row): void
    {
        $req = ApprovalRequest::where('type', 'memory_note')->where('subject_id', $row->id)->where('status', 'pending')
            ->orderBy('created_at')->first();
        $req ??= ApprovalRequest::create([
            'type' => 'memory_note', 'subject_id' => $row->id, 'requested_by_type' => 'agent',
            'payload' => ['title' => $row->title, 'scope' => $row->scope, 'reason' => 'added_by_file'],
        ]);
        $row->update(['approval_request_id' => $req->id]);
    }

    /** Logs that secrets were masked in the index copy; never the matched text. */
    private function auditRedaction(MemoryRecord $row, string $path, int $count): void
    {
        if ($count > 0) {
            Audit::record('memory.secret.redacted', $row, 'allowed', ['count' => $count, 'path' => $path, 'source' => 'reindex'], null);
        }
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
