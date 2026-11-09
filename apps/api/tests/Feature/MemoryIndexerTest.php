<?php

namespace Tests\Feature;

use App\Models\ApprovalRequest;
use App\Models\MemoryRecord;
use App\Models\Project;
use App\Services\Memory\MemoryIndexer;
use App\Services\Memory\NoteFile;
use App\Services\Memory\Vault;
use Illuminate\Foundation\Testing\RefreshDatabase;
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
        $this->assertSame(0, $this->indexer()->syncAll()['added']);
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
        $req = ApprovalRequest::create(['type' => 'memory_note', 'payload' => [], 'status' => 'pending']);
        $this->indexer()->syncAll();
        MemoryRecord::where('path', $rel)->update(['approval_request_id' => $req->id]);
        unlink($this->root.'/'.$rel);
        $r = $this->indexer()->syncAll();
        $this->assertSame(1, $r['removed']);
        $this->assertSame(0, MemoryRecord::count());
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
}
