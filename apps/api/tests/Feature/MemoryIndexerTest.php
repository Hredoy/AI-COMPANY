<?php

namespace Tests\Feature;

use App\Models\ApprovalRequest;
use App\Models\MemoryRecord;
use App\Models\Project;
use App\Services\Memory\MemoryIndexer;
use App\Services\Memory\MemoryService;
use App\Services\Memory\NoteFile;
use App\Services\Memory\SecretScanner;
use App\Services\Memory\Vault;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

class MemoryIndexerTest extends TestCase
{
    use RefreshDatabase;

    private string $root;

    protected function setUp(): void
    {
        parent::setUp();
        $this->root = sys_get_temp_dir().DIRECTORY_SEPARATOR.'vault-idx-'.uniqid();
        config(['memory.vault_path' => $this->root, 'memory.sync_ttl_seconds' => 0]);
    }

    protected function tearDown(): void
    {
        $this->rm($this->root);
        parent::tearDown();
    }

    private function rm(string $d): void
    {
        if (! is_dir($d)) {
            return;
        }
        foreach (scandir($d) as $f) {
            if ($f === '.' || $f === '..') {
                continue;
            }
            is_dir("$d/$f") ? $this->rm("$d/$f") : @unlink("$d/$f");
        }
        @rmdir($d);
    }

    private function note(array $o = []): NoteFile
    {
        $o = array_merge([
            'id' => (string) Str::uuid(), 'kind' => 'lesson', 'scope' => 'org', 'scopeId' => null,
            'status' => 'approved', 'title' => 'Use retries', 'body' => 'Always retry the flaky call.',
            'confidence' => 0.8, 'sourceRefs' => [], 'createdBy' => 'ceo', 'createdAt' => '2026-11-10T00:00:00Z',
        ], $o);

        return new NoteFile(...$o);
    }

    private function putNote(NoteFile $n, ?string $rel = null): string
    {
        $v = new Vault($this->root);
        $rel ??= $v->relPath($n->scope, $n->scopeId, $n->title, $n->id);
        $v->write($rel, $n);

        return $rel;
    }

    private function indexer(): MemoryIndexer
    {
        return app(MemoryIndexer::class);
    }

    public function test_new_file_is_indexed(): void
    {
        $n = $this->note();
        $rel = $this->putNote($n);
        $r = $this->indexer()->syncAll();
        $this->assertSame(1, $r['added']);
        $row = MemoryRecord::where('path', $rel)->first();
        $this->assertSame('Use retries', $row->title);
        $this->assertSame(80, $row->confidence);
        $this->assertFalse($row->broken);
        $this->assertSame(hash('sha256', file_get_contents($this->root.'/'.$rel)), trim($row->content_hash));
        $audits = DB::table('audit_logs')->count();
        $r2 = $this->indexer()->syncAll();
        $this->assertSame([0, 0, 0], [$r2['added'], $r2['updated'], $r2['removed']]);
        $this->assertSame($audits, DB::table('audit_logs')->count());
    }

    public function test_edited_body_updates_index(): void
    {
        $n = $this->note();
        $rel = $this->putNote($n);
        $this->indexer()->syncAll();
        $this->putNote($this->note(['id' => $n->id, 'body' => 'New body text']), $rel);
        $r = $this->indexer()->syncAll();
        $this->assertSame(1, $r['updated']);
        $this->assertSame('New body text', MemoryRecord::where('path', $rel)->value('body'));
    }

    public function test_deleted_file_removes_row_and_rejects_pending_request(): void
    {
        $n = $this->note(['status' => 'proposed']);
        $rel = $this->putNote($n);
        $this->putNote($this->note(['title' => 'Keeper']));
        $req = ApprovalRequest::create(['type' => 'memory_note', 'payload' => [], 'status' => 'pending']);
        $this->indexer()->syncAll();
        MemoryRecord::where('path', $rel)->update(['approval_request_id' => $req->id]);
        unlink($this->root.'/'.$rel);
        $r = $this->indexer()->syncAll();
        $this->assertSame(1, $r['removed']);
        $this->assertSame(1, MemoryRecord::count());
        $this->assertSame('rejected', $req->fresh()->status);
    }

    public function test_ceo_frontmatter_approval_closes_request_and_audits(): void
    {
        $n = $this->note(['status' => 'proposed']);
        $rel = $this->putNote($n);
        $this->indexer()->syncAll();
        $req = ApprovalRequest::create(['type' => 'memory_note', 'payload' => [], 'status' => 'pending']);
        MemoryRecord::where('path', $rel)->update(['approval_request_id' => $req->id]);
        $this->putNote($this->note(['id' => $n->id, 'status' => 'approved']), $rel);
        $r = $this->indexer()->syncAll();
        $this->assertSame(1, $r['approved_by_edit']);
        $this->assertSame('approved', $req->fresh()->status);
        $this->assertNotNull($req->fresh()->decided_at);
        $this->assertSame('approved', MemoryRecord::where('path', $rel)->value('status'));
        $this->assertSame(1, DB::table('audit_logs')->where('action', 'memory.approve.file_edit')->count());
    }

    public function test_scope_widened_by_file_edit_is_accepted(): void
    {
        $p = Project::create(['key' => 'ERP1', 'name' => 'ERP']);
        $n = $this->note(['scope' => 'project', 'scopeId' => 'ERP1', 'status' => 'proposed']);
        $rel = $this->putNote($n);
        $this->indexer()->syncAll();
        $row = MemoryRecord::where('path', $rel)->first();
        $this->assertSame($p->id, $row->project_id);
        $req = ApprovalRequest::create(['type' => 'memory_note', 'payload' => [], 'status' => 'pending']);
        $row->update(['approval_request_id' => $req->id]);
        $this->putNote($this->note(['id' => $n->id, 'scope' => 'org', 'scopeId' => null, 'status' => 'approved']), $rel);
        $this->indexer()->syncAll();
        $row = $row->fresh();
        $this->assertSame('org', $row->scope);
        $this->assertNull($row->project_id);
        $this->assertSame('approved', $req->fresh()->status);
        $this->assertSame(1, DB::table('audit_logs')->where('action', 'memory.approve.file_edit')->count());
    }

    public function test_broken_frontmatter_is_skipped_and_not_fatal(): void
    {
        $a = $this->note(['title' => 'Alpha']);
        $b = $this->note(['title' => 'Beta']);
        $relA = $this->putNote($a);
        $relB = $this->putNote($b);
        $this->indexer()->syncAll();
        file_put_contents($this->root.'/'.$relA, "---\nnot valid\n");
        file_put_contents($this->root.'/org/stray.md', 'no frontmatter at all');
        $r = $this->indexer()->syncAll();
        $this->assertContains($relA, $r['skipped']);
        $this->assertContains('org/stray.md', $r['skipped']);
        $this->assertTrue(MemoryRecord::where('path', $relA)->first()->broken);
        $this->assertFalse(MemoryRecord::where('path', $relB)->first()->broken);
        $this->assertSame(2, MemoryRecord::count());
        // fixed later
        $this->putNote($this->note(['id' => $a->id, 'title' => 'Alpha']), $relA);
        $this->indexer()->syncAll();
        $this->assertFalse(MemoryRecord::where('path', $relA)->first()->broken);
    }

    public function test_secret_in_edited_file_is_masked_in_index_not_in_file(): void
    {
        $n = $this->note();
        $rel = $this->putNote($n);
        $this->indexer()->syncAll();
        $this->putNote($this->note(['id' => $n->id, 'body' => 'deploy with token: abc123supersecret ok']), $rel);
        $this->indexer()->syncAll();
        $this->assertStringNotContainsString('abc123supersecret', MemoryRecord::where('path', $rel)->value('body'));
        $this->assertStringContainsString('[REDACTED]', MemoryRecord::where('path', $rel)->value('body'));
        $this->assertStringContainsString('abc123supersecret', file_get_contents($this->root.'/'.$rel));
    }

    private function seedPending(): array
    {
        $rels = [];
        foreach (['A', 'B', 'C', 'D'] as $t) {
            $rels[] = $this->putNote($this->note(['title' => "Note $t"]));
        }
        $this->indexer()->syncAll();
        $req = ApprovalRequest::create(['type' => 'memory_note', 'payload' => [], 'status' => 'pending']);
        MemoryRecord::where('path', $rels[0])->update(['approval_request_id' => $req->id]);

        return [$rels, $req];
    }

    public function test_missing_vault_deletes_nothing(): void
    {
        [$rels, $req] = $this->seedPending();
        config(['memory.vault_path' => $this->root.'-gone']);
        $r = $this->indexer()->syncAll();
        $this->assertSame('vault_missing', $r['refused']);
        $this->assertSame(4, MemoryRecord::count());
        $this->assertSame('pending', $req->fresh()->status);
        $this->assertDirectoryDoesNotExist($this->root.'-gone');
    }

    public function test_emptied_vault_deletes_nothing(): void
    {
        [$rels, $req] = $this->seedPending();
        foreach ($rels as $rel) {
            unlink($this->root.'/'.$rel);
        }
        $r = $this->indexer()->syncAll();
        $this->assertSame('mass_delete', $r['refused']);
        $this->assertSame(4, MemoryRecord::count());
        $this->assertSame('pending', $req->fresh()->status);
    }

    public function test_mass_deletion_over_half_is_refused(): void
    {
        [$rels] = $this->seedPending();
        foreach (array_slice($rels, 0, 3) as $rel) {
            unlink($this->root.'/'.$rel);
        }
        $this->assertSame('mass_delete', $this->indexer()->syncAll()['refused']);
        $this->assertSame(4, MemoryRecord::count());
    }

    public function test_scope_only_edit_approves_proposed_note_in_index(): void
    {
        Project::create(['key' => 'ERP2', 'name' => 'ERP']);
        $n = $this->note(['scope' => 'project', 'scopeId' => 'ERP2', 'status' => 'proposed']);
        $rel = $this->putNote($n);
        $this->indexer()->syncAll();
        $req = ApprovalRequest::create(['type' => 'memory_note', 'payload' => [], 'status' => 'pending']);
        MemoryRecord::where('path', $rel)->update(['approval_request_id' => $req->id]);
        $this->putNote($this->note(['id' => $n->id, 'scope' => 'org', 'scopeId' => null, 'status' => 'proposed']), $rel);
        $this->indexer()->syncAll();
        $row = MemoryRecord::where('path', $rel)->first();
        $this->assertSame('approved', $row->status);
        $this->assertSame('approved', $req->fresh()->status);
        $this->assertSame(1, DB::table('audit_logs')->where('action', 'memory.approve.file_edit')->count());

        // The decision is written back to the file (status line only), so the vault can rebuild the index.
        $text = file_get_contents($this->root.'/'.$rel);
        $this->assertStringContainsString("status: approved\n", $text);
        $this->assertStringNotContainsString('status: proposed', $text);
        $this->assertSame(hash('sha256', $text), trim($row->content_hash));
        $audits = DB::table('audit_logs')->count();
        $r = $this->indexer()->syncAll();
        $this->assertSame([0, 0, 0, 0], [$r['added'], $r['updated'], $r['removed'], $r['approved_by_edit']]);
        $this->assertSame($audits, DB::table('audit_logs')->count());

        MemoryRecord::query()->delete();
        $this->indexer()->syncAll();
        $this->assertSame('approved', MemoryRecord::where('path', $rel)->value('status'));
    }

    /** An indexer that runs $mid after it listed the vault files and before it scans the index rows. */
    private function racingIndexer(\Closure $mid): MemoryIndexer
    {
        return new class(app(SecretScanner::class), $mid) extends MemoryIndexer
        {
            public function __construct(SecretScanner $s, private \Closure $mid)
            {
                parent::__construct($s);
            }

            protected function listFiles(Vault $vault): array
            {
                $files = parent::listFiles($vault);
                ($this->mid)();

                return $files;
            }
        };
    }

    public function test_capture_during_sync_is_not_deleted_and_keeps_its_request(): void
    {
        foreach (['A', 'B', 'C', 'D'] as $t) {
            $this->putNote($this->note(['title' => "Note $t"]));
        }
        $this->indexer()->syncAll();
        $captured = null;
        $r = $this->racingIndexer(function () use (&$captured) {
            $captured = app(MemoryService::class)->capture([
                'kind' => 'lesson', 'scope' => 'org', 'title' => 'Mid sync lesson', 'body' => 'Captured while syncing.', 'dedupe_key' => 'race:1',
            ]);
        })->syncAll();
        $this->assertNotNull($captured);
        $this->assertSame(0, $r['removed']);
        $row = MemoryRecord::find($captured->id);
        $this->assertNotNull($row);
        $this->assertSame('race:1', $row->dedupe_key);
        $this->assertSame('pending', ApprovalRequest::find($captured->approval_request_id)->status);

        // The next sync sees the file and leaves the row as it is.
        $r2 = $this->indexer()->syncAll();
        $this->assertSame([0, 0, 0], [$r2['added'], $r2['updated'], $r2['removed']]);
        $row = $row->fresh();
        $this->assertSame(['proposed', 'race:1', $captured->approval_request_id], [$row->status, $row->dedupe_key, $row->approval_request_id]);
        $this->assertSame(1, ApprovalRequest::count());
    }

    public function test_row_created_during_sync_is_not_deleted_even_without_file(): void
    {
        foreach (['A', 'B', 'C', 'D'] as $t) {
            $this->putNote($this->note(['title' => "Note $t"]));
        }
        $this->indexer()->syncAll();
        $r = $this->racingIndexer(function () {
            MemoryRecord::create(['path' => 'org/not-yet-written.md', 'kind' => 'lesson', 'scope' => 'org', 'status' => 'approved',
                'title' => 'Ghost', 'body' => 'Ghost body', 'content_hash' => str_repeat('0', 64)]);
        })->syncAll();
        $this->assertSame(0, $r['removed']);
        $this->assertSame(1, MemoryRecord::where('path', 'org/not-yet-written.md')->count());
    }

    public function test_file_restored_after_listing_keeps_its_row(): void
    {
        $rels = [];
        foreach (['A', 'B', 'C', 'D'] as $t) {
            $rels[] = $this->putNote($this->note(['title' => "Note $t"]));
        }
        $this->indexer()->syncAll();
        $abs = $this->root.'/'.$rels[0];
        $text = file_get_contents($abs);
        unlink($abs);
        $r = $this->racingIndexer(fn () => file_put_contents($abs, $text))->syncAll();
        $this->assertSame(0, $r['removed']);
        $this->assertSame(4, MemoryRecord::count());
    }

    public function test_hand_added_proposed_file_gets_a_pending_request_and_audit(): void
    {
        $n = $this->note(['status' => 'proposed', 'createdBy' => 'BE-001']);
        $rel = $this->putNote($n);
        $this->indexer()->syncAll();
        $row = MemoryRecord::where('path', $rel)->first();
        $this->assertNotNull($row->approval_request_id);
        $req = ApprovalRequest::find($row->approval_request_id);
        $this->assertSame(['memory_note', 'pending', $n->id], [$req->type, $req->status, $req->subject_id]);
        $audit = DB::table('audit_logs')->where('action', 'memory.note.added_by_file')->first();
        $this->assertNotNull($audit);
        $this->assertSame($n->id, $audit->subject_id);
        $this->assertEquals(['path' => $rel, 'status' => 'proposed', 'scope' => 'org'], json_decode($audit->meta, true));
        $this->indexer()->syncAll();
        $this->assertSame(1, ApprovalRequest::count());
    }

    public function test_re_added_proposed_file_relinks_existing_pending_request(): void
    {
        $n = $this->note(['status' => 'proposed']);
        $req = ApprovalRequest::create(['type' => 'memory_note', 'subject_id' => $n->id, 'payload' => [], 'status' => 'pending']);
        $rel = $this->putNote($n);
        $this->indexer()->syncAll();
        $this->assertSame($req->id, MemoryRecord::where('path', $rel)->value('approval_request_id'));
        $this->assertSame(1, ApprovalRequest::count());
    }

    public function test_ceo_file_without_status_indexes_approved(): void
    {
        $n = $this->note(['createdBy' => 'ceo:1']);
        $rel = $this->putNote($n);
        $abs = $this->root.'/'.$rel;
        file_put_contents($abs, str_replace("status: approved\n", '', file_get_contents($abs)));
        $this->indexer()->syncAll();
        $this->assertSame('approved', MemoryRecord::where('path', $rel)->value('status'));
    }

    public function test_reindex_redaction_is_audited_without_the_secret(): void
    {
        $n = $this->note(['body' => 'deploy with token: abc123supersecret ok']);
        $rel = $this->putNote($n);
        $this->indexer()->syncAll();
        $audit = DB::table('audit_logs')->where('action', 'memory.secret.redacted')->first();
        $this->assertNotNull($audit);
        $this->assertSame($n->id, $audit->subject_id);
        $this->assertEquals(['count' => 1, 'path' => $rel, 'source' => 'reindex'], json_decode($audit->meta, true));
        $this->assertStringNotContainsString('abc123supersecret', (string) $audit->meta);
    }

    public function test_reindex_command_reports_a_running_sync(): void
    {
        $this->putNote($this->note());
        $lock = Cache::lock('memory:index:sync', 60);
        $this->assertTrue($lock->get());
        config(['memory.lock_wait_seconds' => 0]);
        $this->artisan('memory:reindex')->expectsOutputToContain('sync is running')->assertExitCode(1);
        $this->assertSame(0, MemoryRecord::count());
        $lock->release();
    }

    public function test_duplicate_note_ids_are_stable_and_listed_as_skipped(): void
    {
        $n = $this->note(['title' => 'Original']);
        $relA = $this->putNote($n);
        $relB = $this->putNote($this->note(['id' => $n->id, 'title' => 'Copy']));
        $r1 = $this->indexer()->syncAll();
        $this->assertSame(1, MemoryRecord::count());
        $this->assertCount(1, $r1['skipped']);
        $audits = DB::table('audit_logs')->count();
        $path = MemoryRecord::first()->path;
        $r2 = $this->indexer()->syncAll();
        $this->assertSame($path, MemoryRecord::first()->path);
        $this->assertSame(1, MemoryRecord::count());
        $this->assertCount(1, $r2['skipped']);
        $this->assertSame([0, 0, 0], [$r2['added'], $r2['updated'], $r2['removed']]);
        $this->assertSame($audits, DB::table('audit_logs')->count());
        $this->assertContains(array_values(array_diff([$relA, $relB], [$path]))[0], $r2['skipped']);
    }

    public function test_reindex_command_prints_result(): void
    {
        $this->putNote($this->note());
        $this->artisan('memory:reindex')->expectsOutputToContain('"added": 1')->assertExitCode(0);
    }

    private function scopeOnlyApproved(): array
    {
        Project::create(['key' => 'ERP3', 'name' => 'ERP']);
        $n = $this->note(['scope' => 'project', 'scopeId' => 'ERP3', 'status' => 'proposed']);
        $rel = $this->putNote($n);
        $this->indexer()->syncAll();
        $this->putNote($this->note(['id' => $n->id, 'status' => 'proposed']), $rel);
        $this->indexer()->syncAll();
        $this->assertSame('approved', MemoryRecord::first()->status);

        return [$n, $rel];
    }

    public function test_scope_only_approval_survives_later_body_edit(): void
    {
        [$n, $rel] = $this->scopeOnlyApproved();
        $audits = DB::table('audit_logs')->count();
        $this->putNote($this->note(['id' => $n->id, 'status' => 'proposed', 'body' => 'Edited later']), $rel);
        $this->indexer()->syncAll();
        $this->assertSame('approved', MemoryRecord::first()->status);
        $this->assertSame('Edited later', MemoryRecord::first()->body);
        $this->assertSame($audits, DB::table('audit_logs')->count());
    }

    public function test_scope_only_approval_survives_file_move(): void
    {
        [$n, $rel] = $this->scopeOnlyApproved();
        $audits = DB::table('audit_logs')->count();
        $new = 'org/moved-'.basename($rel);
        @mkdir($this->root.'/org', 0775, true);
        rename($this->root.'/'.$rel, $this->root.'/'.$new);
        $this->indexer()->syncAll();
        $this->assertSame(1, MemoryRecord::count());
        $this->assertSame($new, MemoryRecord::first()->path);
        $this->assertSame('approved', MemoryRecord::first()->status);
        $this->assertSame($audits, DB::table('audit_logs')->count());
    }
}
