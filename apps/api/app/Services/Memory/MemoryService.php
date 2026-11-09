<?php

namespace App\Services\Memory;

use App\Models\ApprovalRequest;
use App\Models\Employee;
use App\Models\MemoryRecord;
use App\Models\Project;
use App\Models\User;
use App\Services\Audit;
use Illuminate\Contracts\Cache\LockTimeoutException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * Captures notes into the vault and index, applying the approval line. Every write puts the file and the
 * index row (status/scope/content_hash) in step so MemoryIndexer never mistakes an app decision for a CEO edit.
 */
class MemoryService
{
    private const KINDS = ['lesson', 'decision', 'outcome'];

    private const SCOPES = ['org', 'project', 'employee'];

    public function __construct(private readonly SecretScanner $scanner) {}

    /** Best-effort: never throws. Returns null when the note could not be saved. */
    public function capture(array $spec): ?MemoryRecord
    {
        $dedupe = isset($spec['dedupe_key']) && $spec['dedupe_key'] !== '' ? (string) $spec['dedupe_key'] : null;
        try {
            if ($dedupe !== null && ($existing = MemoryRecord::where('dedupe_key', $dedupe)->first())) {
                return $existing;
            }

            $kind = (string) ($spec['kind'] ?? '');
            if (! in_array($kind, self::KINDS, true)) {
                throw new \InvalidArgumentException('Invalid memory kind.');
            }
            [$scope, $scopeId, $projectId, $employeeId] = $this->resolveScope($spec);

            [$title, $titleHits] = $this->scanner->redact((string) ($spec['title'] ?? ''));
            [$body, $bodyHits] = $this->scanner->redact((string) ($spec['body'] ?? ''));
            $redacted = $titleHits + $bodyHits;
            $title = trim(preg_replace('/\s+/u', ' ', $title) ?? '');
            $body = rtrim($body);
            if ($title === '' || trim($body) === '') {
                throw new \InvalidArgumentException('Memory note needs a title and a body.');
            }

            $reason = null;
            if (! empty($spec['ceo']) || $kind === 'decision') {
                $status = 'approved';
            } elseif ($kind === 'outcome') {
                $status = 'unreviewed';
            } elseif ($scope === 'org') {
                $status = 'proposed';
                $reason = 'wider_scope';
            } elseif ($this->contradicts(array_merge($spec, ['title' => $title, 'body' => $body]))) {
                $status = 'proposed';
                $reason = 'contradiction';
            } else {
                $status = 'unreviewed';
            }

            $vault = new Vault((string) config('memory.vault_path'));
            $id = (string) Str::uuid();
            $note = new NoteFile(
                id: $id, kind: $kind, scope: $scope, scopeId: $scopeId, status: $status,
                title: $title, body: $body,
                confidence: max(0.0, min(1.0, (float) ($spec['confidence'] ?? 0.5))),
                sourceRefs: array_values(array_map('strval', (array) ($spec['source_refs'] ?? []))),
                createdBy: (string) ($spec['created_by'] ?? ''),
                createdAt: now()->utc()->format('Y-m-d\TH:i:s\Z'),
            );
            $rel = $vault->relPath($scope, $scopeId, $title, $id);
            $rendered = $note->render();

            // File and row are written under the vault/index lock so a sync never sees one without the other.
            // A timeout lands in the catch below: the capture fails closed.
            return MemoryIndexer::locked(function () use ($vault, $note, $rel, $rendered, $dedupe, $projectId, $employeeId, $reason, $id, $title, $scope, $body, $redacted) {
                try {
                    $vault->write($rel, $note);

                    return DB::transaction(function () use ($note, $rel, $rendered, $dedupe, $projectId, $employeeId, $reason, $id, $title, $scope, $body, $redacted) {
                        $record = new MemoryRecord([
                            'dedupe_key' => $dedupe, 'path' => $rel, 'kind' => $note->kind, 'scope' => $scope,
                            'scope_id' => $note->scopeId, 'project_id' => $projectId, 'employee_id' => $employeeId,
                            'status' => $note->status, 'title' => $note->title, 'body' => $body,
                            'confidence' => (int) round($note->confidence * 100), 'source_refs' => $note->sourceRefs,
                            'created_by' => $note->createdBy === '' ? null : $note->createdBy,
                            'content_hash' => hash('sha256', $rendered), 'broken' => false,
                        ]);
                        $record->id = $id;
                        $record->save();
                        if ($reason !== null) {
                            $req = ApprovalRequest::create([
                                'type' => 'memory_note', 'subject_id' => $id, 'requested_by_type' => 'agent',
                                'payload' => ['title' => $title, 'scope' => $scope, 'reason' => $reason],
                            ]);
                            $record->update(['approval_request_id' => $req->id]);
                        }
                        if ($redacted > 0) {
                            // Count and place only; the matched text is never logged.
                            Audit::record('memory.secret.redacted', $record, 'allowed', ['count' => $redacted, 'path' => $rel, 'source' => 'capture']);
                        }

                        return $record->fresh();
                    });
                } catch (\Throwable $e) {
                    // Still under the lock, so no sync can index the orphan file in between.
                    try {
                        $vault->delete($rel);
                    } catch (\Throwable) {
                    }
                    throw $e;
                }
            });
        } catch (\Throwable $e) {
            if ($dedupe !== null) {
                try {
                    // Lost a race with a concurrent capture of the same key.
                    if ($existing = MemoryRecord::where('dedupe_key', $dedupe)->first()) {
                        return $existing;
                    }
                } catch (\Throwable) {
                }
            }
            try {
                report($e);
                Audit::record('memory.capture.failed', null, 'denied', [
                    'kind' => $spec['kind'] ?? null, 'scope' => $spec['scope'] ?? null, 'error' => class_basename($e),
                ]);
            } catch (\Throwable) {
            }

            return null;
        }
    }

    public function approve(ApprovalRequest $r, User $ceo): bool
    {
        return $this->decide($r, $ceo, 'approved');
    }

    public function reject(ApprovalRequest $r, User $ceo): bool
    {
        return $this->decide($r, $ceo, 'rejected');
    }

    /** True when a live lesson/decision with the same scope and a near-identical title says something different. */
    public function contradicts(array $spec): bool
    {
        try {
            [$scope, $scopeId] = $this->resolveScope($spec);
        } catch (\Throwable) {
            return false;
        }
        $tokens = $this->tokens((string) ($spec['title'] ?? ''));
        if ($tokens === []) {
            return false;
        }
        $hash = $this->bodyHash((string) ($spec['body'] ?? ''));
        $q = MemoryRecord::whereIn('kind', ['lesson', 'decision'])->where('status', '!=', 'rejected')->where('scope', $scope);
        $scopeId === null ? $q->whereNull('scope_id') : $q->where('scope_id', $scopeId);
        foreach ($q->get(['title', 'body']) as $row) {
            $other = $this->tokens($row->title);
            $union = count(array_unique(array_merge($tokens, $other)));
            if ($union === 0) {
                continue;
            }
            $jaccard = count(array_intersect($tokens, $other)) / $union;
            if ($jaccard >= 0.6 && $this->bodyHash($row->body) !== $hash) {
                return true;
            }
        }

        return false;
    }

    /**
     * Runs under the vault/index lock (the reconciling syncAll and the status write alike), so no sync can
     * interleave with the decision.
     *
     * @throws MemoryBusyException when a sync holds the lock past memory.lock_wait_seconds
     * @throws NoteUnavailableException when the file is missing or cannot be parsed
     */
    private function decide(ApprovalRequest $r, User $ceo, string $decision): bool
    {
        if ($r->type !== 'memory_note') {
            return false;
        }
        try {
            return MemoryIndexer::locked(fn () => $this->decideLocked($r, $ceo, $decision));
        } catch (LockTimeoutException) {
            throw new MemoryBusyException('The vault is being re-indexed; try again in a moment.');
        }
    }

    private function decideLocked(ApprovalRequest $r, User $ceo, string $decision): bool
    {
        $req = ApprovalRequest::find($r->id);
        if ($req === null || $req->status !== 'pending') {
            return false;
        }
        $record = MemoryRecord::find($req->subject_id);
        if ($record !== null) {
            $vault = new Vault((string) config('memory.vault_path'));
            $raw = $this->readParsable($vault, $record);
            if (hash('sha256', $raw) !== trim((string) $record->content_hash)) {
                // Unsynced external (CEO) edit: let the indexer take it in first; it may decide the request itself.
                app(MemoryIndexer::class)->syncAll();
                $req = ApprovalRequest::find($r->id);
                if ($req === null || $req->status !== 'pending') {
                    return false;
                }
                $record = MemoryRecord::find($req->subject_id);
                if ($record !== null) {
                    $this->readParsable($vault, $record);
                }
            }
        }

        return DB::transaction(function () use ($r, $ceo, $decision) {
            $req = ApprovalRequest::whereKey($r->id)->lockForUpdate()->first();
            if ($req === null || $req->status !== 'pending') {
                return false;
            }
            $record = MemoryRecord::whereKey($req->subject_id)->lockForUpdate()->first();
            if ($record !== null) {
                $this->setStatus($record, $decision);
            }
            $req->update(['status' => $decision, 'decided_by' => $ceo->id, 'decided_at' => now()]);
            Audit::record(
                $decision === 'approved' ? 'memory.approve' : 'memory.reject',
                $record,
                $decision === 'approved' ? 'allowed' : 'denied',
                ['approval_request_id' => $req->id],
                $ceo->id,
            );

            return true;
        });
    }

    /** @throws NoteUnavailableException when the file is missing or cannot be parsed */
    private function readParsable(Vault $vault, MemoryRecord $record): string
    {
        $raw = $vault->read($record->path);
        if ($raw === null || NoteFile::parse($raw) === null) {
            throw new NoteUnavailableException('The note file is missing or unreadable.');
        }

        return $raw;
    }

    /** Changes only the frontmatter `status:` line of the file's own text; row status and hash follow in step. */
    private function setStatus(MemoryRecord $record, string $status): void
    {
        $vault = new Vault((string) config('memory.vault_path'));
        $raw = $this->readParsable($vault, $record);
        $text = NoteFile::withStatus($raw, $status);
        if ($text === null) {
            throw new NoteUnavailableException('The note file has no status line.');
        }
        $vault->writeRaw($record->path, $text);
        $record->update(['status' => $status, 'content_hash' => hash('sha256', $text), 'broken' => false]);
    }

    /** @return array{0:string, 1:?string, 2:?string, 3:?string} scope, scope_id, project_id, employee_id */
    private function resolveScope(array $spec): array
    {
        $scope = (string) ($spec['scope'] ?? '');
        if (! in_array($scope, self::SCOPES, true)) {
            throw new \InvalidArgumentException('Invalid memory scope.');
        }
        if ($scope === 'org') {
            return ['org', null, null, null];
        }
        if ($scope === 'project') {
            $p = Project::find($spec['project_id'] ?? null);
            if ($p === null) {
                throw new \InvalidArgumentException('Unknown project.');
            }

            return ['project', $p->key, $p->id, null];
        }
        $e = Employee::find($spec['employee_id'] ?? null);
        if ($e === null) {
            throw new \InvalidArgumentException('Unknown employee.');
        }

        return ['employee', $e->employee_id, null, $e->id];
    }

    /** @return array<int, string> */
    private function tokens(string $s): array
    {
        return array_values(array_unique(preg_split('/[^\p{L}\p{N}]+/u', mb_strtolower($s), -1, PREG_SPLIT_NO_EMPTY) ?: []));
    }

    private function bodyHash(string $body): string
    {
        return hash('sha256', trim($this->scanner->redact($body)[0]));
    }
}
