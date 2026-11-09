<?php

namespace Tests\Feature;

use App\Models\ApprovalRequest;
use App\Models\Department;
use App\Models\Employee;
use App\Models\MemoryRecord;
use App\Models\Project;
use App\Models\User;
use App\Services\Memory\MemoryIndexer;
use App\Services\Memory\MemoryService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class MemoryServiceTest extends TestCase
{
    use RefreshDatabase;

    private string $root;

    protected function setUp(): void
    {
        parent::setUp();
        $this->root = sys_get_temp_dir().DIRECTORY_SEPARATOR.'vault-svc-'.uniqid();
        config(['memory.vault_path' => $this->root, 'memory.sync_ttl_seconds' => 0]);
    }

    protected function tearDown(): void
    {
        $this->rm($this->root);
        parent::tearDown();
    }

    private function rm(string $d): void
    {
        if (is_file($d)) {
            @unlink($d);

            return;
        }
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

    private function svc(): MemoryService
    {
        return app(MemoryService::class);
    }

    private function project(): Project
    {
        return Project::firstOrCreate(['key' => 'ALPHA'], ['name' => 'Alpha']);
    }

    private function spec(array $o = []): array
    {
        return array_merge([
            'kind' => 'lesson', 'title' => 'Use retries on flaky calls', 'body' => 'Always retry the flaky call twice.',
            'scope' => 'project', 'project_id' => $this->project()->id, 'created_by' => 'SEO-001', 'source_refs' => ['task:1'],
        ], $o);
    }

    private function assertSyncNoop(): void
    {
        $audits = DB::table('audit_logs')->count();
        $res = app(MemoryIndexer::class)->syncAll();
        $this->assertSame(0, $res['updated'], 'indexer saw an app write as an edit');
        $this->assertSame(0, $res['added']);
        $this->assertSame(0, $res['removed']);
        $this->assertSame(0, $res['approved_by_edit']);
        $this->assertSame([], $res['skipped']);
        $this->assertSame($audits, DB::table('audit_logs')->count());
        $this->assertSame(0, DB::table('audit_logs')->where('action', 'like', 'memory.%.file_edit')->count());
    }

    public function test_decision_saves_approved(): void
    {
        $r = $this->svc()->capture($this->spec(['kind' => 'decision', 'scope' => 'org']));
        $this->assertSame('approved', $r->status);
        $this->assertNull($r->approval_request_id);
        $this->assertStringStartsWith('org/', $r->path);
        $this->assertSyncNoop();
    }

    public function test_outcome_saves_unreviewed(): void
    {
        $r = $this->svc()->capture($this->spec(['kind' => 'outcome']));
        $this->assertSame('unreviewed', $r->status);
        $this->assertSame('ALPHA', $r->scope_id);
        $this->assertStringStartsWith('projects/alpha/', $r->path);
        $this->assertSyncNoop();
    }

    public function test_project_lesson_saves_unreviewed_without_approval_request(): void
    {
        $r = $this->svc()->capture($this->spec());
        $this->assertSame('unreviewed', $r->status);
        $this->assertSame(0, ApprovalRequest::where('type', 'memory_note')->count());
        $this->assertFileExists($this->root.'/'.$r->path);
        $this->assertSyncNoop();
    }

    public function test_employee_scope_resolves_employee_code(): void
    {
        $d = Department::firstOrCreate(['key' => 'eng'], ['name' => 'Engineering']);
        $e = Employee::create(['employee_id' => 'BE-001', 'name' => 'Be One', 'role' => 'Dev', 'department_id' => $d->id, 'status' => 'active']);
        $r = $this->svc()->capture($this->spec(['scope' => 'employee', 'project_id' => null, 'employee_id' => $e->id]));
        $this->assertSame('BE-001', $r->scope_id);
        $this->assertSame($e->id, $r->employee_id);
        $this->assertStringStartsWith('employees/', $r->path);
        $this->assertSyncNoop();
    }

    public function test_org_lesson_waits_with_approval_request(): void
    {
        $r = $this->svc()->capture($this->spec(['scope' => 'org']));
        $this->assertSame('proposed', $r->status);
        $req = ApprovalRequest::findOrFail($r->approval_request_id);
        $this->assertSame('memory_note', $req->type);
        $this->assertSame('pending', $req->status);
        $this->assertSame($r->id, $req->subject_id);
        $this->assertSame('wider_scope', $req->payload['reason']);
        $this->assertSyncNoop();
    }

    public function test_contradicting_project_lesson_waits(): void
    {
        $spec = $this->spec();
        $first = $this->svc()->capture($spec);
        $this->assertSame('unreviewed', $first->status);
        $second = $this->svc()->capture(array_merge($spec, ['body' => 'Never retry the flaky call; fail fast instead.']));
        $this->assertSame('proposed', $second->status);
        $this->assertSame('contradiction', ApprovalRequest::find($second->approval_request_id)->payload['reason']);
        $this->assertSyncNoop();
    }

    public function test_unrelated_title_does_not_contradict(): void
    {
        $spec = $this->spec();
        $this->svc()->capture($spec);
        $r = $this->svc()->capture(array_merge($spec, ['title' => 'Cache the sitemap nightly', 'body' => 'Different.']));
        $this->assertSame('unreviewed', $r->status);
    }

    public function test_capture_with_same_dedupe_key_twice_makes_one_note_and_one_request(): void
    {
        $spec = $this->spec(['scope' => 'org', 'dedupe_key' => 'task:9:lesson']);
        $a = $this->svc()->capture($spec);
        $b = $this->svc()->capture($spec);
        $this->assertSame($a->id, $b->id);
        $this->assertSame(1, MemoryRecord::count());
        $this->assertSame(1, ApprovalRequest::where('type', 'memory_note')->count());
        $this->assertCount(1, glob($this->root.'/org/*.md'));
    }

    public function test_approve_endpoint_flips_status_and_file(): void
    {
        $ceo = User::factory()->create(['role' => 'ceo']);
        $this->actingAs($ceo, 'sanctum');
        $r = $this->svc()->capture($this->spec(['scope' => 'org']));
        $this->postJson('/api/v1/approvals/'.$r->approval_request_id.'/approve')->assertOk();
        $r->refresh();
        $this->assertSame('approved', $r->status);
        $this->assertStringContainsString('status: approved', file_get_contents($this->root.'/'.$r->path));
        $this->assertSame('approved', ApprovalRequest::find($r->approval_request_id)->status);
        $this->assertSyncNoop();
        $this->postJson('/api/v1/approvals/'.$r->approval_request_id.'/approve')->assertStatus(409)->assertJsonPath('error.code', 'not_pending');
    }

    public function test_reject_keeps_file_marks_rejected(): void
    {
        $ceo = User::factory()->create(['role' => 'ceo']);
        $this->actingAs($ceo, 'sanctum');
        $r = $this->svc()->capture($this->spec(['scope' => 'org']));
        $this->postJson('/api/v1/approvals/'.$r->approval_request_id.'/reject')->assertOk();
        $r->refresh();
        $this->assertSame('rejected', $r->status);
        $this->assertFileExists($this->root.'/'.$r->path);
        $this->assertStringContainsString('status: rejected', file_get_contents($this->root.'/'.$r->path));
        $this->assertSame('rejected', ApprovalRequest::find($r->approval_request_id)->status);
        $this->assertSyncNoop();
        $this->postJson('/api/v1/approvals/'.$r->approval_request_id.'/reject')->assertStatus(409)->assertJsonPath('error.code', 'not_pending');
    }

    public function test_capture_survives_unwritable_vault(): void
    {
        $file = sys_get_temp_dir().DIRECTORY_SEPARATOR.'vault-file-'.uniqid();
        file_put_contents($file, 'x');
        config(['memory.vault_path' => $file]);
        $this->assertNull($this->svc()->capture($this->spec()));
        $this->assertSame(1, DB::table('audit_logs')->where('action', 'memory.capture.failed')->where('outcome', 'denied')->count());
        $this->assertSame(0, MemoryRecord::count());
        @unlink($file);
    }

    public function test_ceo_created_note_defaults_approved(): void
    {
        $r = $this->svc()->capture($this->spec(['scope' => 'org', 'ceo' => true]));
        $this->assertSame('approved', $r->status);
        $this->assertNull($r->approval_request_id);
        $this->assertSyncNoop();
    }

    public function test_secrets_are_masked_in_file_and_index_and_sync_is_noop(): void
    {
        $r = $this->svc()->capture($this->spec(['body' => 'Use token: abc123secretvalue for the API', 'title' => 'Key sk-abcdefghijklmnop leak']));
        $file = file_get_contents($this->root.'/'.$r->path);
        $this->assertStringNotContainsString('abc123secretvalue', $file);
        $this->assertStringNotContainsString('sk-abcdefghijklmnop', $file);
        $this->assertStringNotContainsString('abc123secretvalue', $r->body);
        $this->assertSyncNoop();
    }

    private function ceo(): void
    {
        $this->actingAs(User::factory()->create(['role' => 'ceo']), 'sanctum');
    }

    public function test_unsynced_scope_edit_is_reconciled_before_approve(): void
    {
        $this->ceo();
        $p = $this->project();
        $r = $this->svc()->capture($this->spec(['scope' => 'org']));
        $abs = $this->root.'/'.$r->path;
        $text = file_get_contents($abs);
        $text = str_replace(['scope: org', 'scope_id: '], ['scope: project', 'scope_id: ALPHA'], $text);
        file_put_contents($abs, $text);

        // The indexer takes the edit in as the CEO's decision and closes the request, so the API answers not_pending.
        $this->postJson('/api/v1/approvals/'.$r->approval_request_id.'/approve')->assertStatus(409)->assertJsonPath('error.code', 'not_pending');
        $r->refresh();
        $this->assertSame(['project', 'ALPHA', $p->id, 'approved'], [$r->scope, $r->scope_id, $r->project_id, $r->status]);
        $this->assertSame(1, DB::table('audit_logs')->where('action', 'memory.approve.file_edit')->count());
        $this->assertSame('approved', ApprovalRequest::find($r->approval_request_id)->status);
        $audits = DB::table('audit_logs')->count();
        $res = app(MemoryIndexer::class)->syncAll();
        $this->assertSame(0, $res['updated']);
        $this->assertSame($audits, DB::table('audit_logs')->count());
    }

    public function test_decision_keeps_unknown_frontmatter_and_block_lists(): void
    {
        $this->ceo();
        foreach (['approve' => 'approved', 'reject' => 'rejected'] as $verb => $status) {
            $r = $this->svc()->capture($this->spec(['scope' => 'org', 'title' => "Note $verb"]));
            $abs = $this->root.'/'.$r->path;
            $text = file_get_contents($abs);
            $text = preg_replace('/^source_refs: .*$/m', "source_refs:\n  - task:1\n  - task:2\ntags: [x]", $text);
            file_put_contents($abs, $text);
            app(MemoryIndexer::class)->syncAll();
            $before = file_get_contents($abs);
            $this->postJson('/api/v1/approvals/'.$r->approval_request_id.'/'.$verb)->assertOk();
            $after = file_get_contents($abs);
            $this->assertSame(str_replace('status: proposed', 'status: '.$status, $before), $after);
            $this->assertStringContainsString("tags: [x]\n", $after);
            $this->assertStringContainsString("  - task:2\n", $after);
            $this->assertSame($status, $r->fresh()->status);
            $this->assertSyncNoop();
        }
    }

    public function test_malformed_file_refuses_decision_and_is_untouched(): void
    {
        $this->ceo();
        $r = $this->svc()->capture($this->spec(['scope' => 'org']));
        $abs = $this->root.'/'.$r->path;
        file_put_contents($abs, "not frontmatter at all\n");
        $this->postJson('/api/v1/approvals/'.$r->approval_request_id.'/approve')->assertStatus(409)->assertJsonPath('error.code', 'note_unavailable');
        $this->postJson('/api/v1/approvals/'.$r->approval_request_id.'/reject')->assertStatus(409)->assertJsonPath('error.code', 'note_unavailable');
        $this->assertSame("not frontmatter at all\n", file_get_contents($abs));
        $this->assertSame('pending', ApprovalRequest::find($r->approval_request_id)->status);
    }

    public function test_deleted_file_refuses_decision_and_is_not_recreated(): void
    {
        $this->ceo();
        $r = $this->svc()->capture($this->spec(['scope' => 'org']));
        unlink($this->root.'/'.$r->path);
        $this->postJson('/api/v1/approvals/'.$r->approval_request_id.'/approve')->assertStatus(409)->assertJsonPath('error.code', 'note_unavailable');
        $this->assertFileDoesNotExist($this->root.'/'.$r->path);
        $this->assertSame('pending', ApprovalRequest::find($r->approval_request_id)->status);
        $this->assertSame('proposed', $r->fresh()->status);
    }

    public function test_capture_redaction_is_audited_with_count_only(): void
    {
        $r = $this->svc()->capture($this->spec(['body' => 'Use token: abc123secretvalue for the API', 'title' => 'Key sk-abcdefghijklmnop leak']));
        $audit = DB::table('audit_logs')->where('action', 'memory.secret.redacted')->first();
        $this->assertNotNull($audit);
        $this->assertSame($r->id, $audit->subject_id);
        $this->assertEquals(['count' => 2, 'path' => $r->path, 'source' => 'capture'], json_decode($audit->meta, true));
        $this->assertStringNotContainsString('abc123secretvalue', (string) $audit->meta);
        $this->assertStringNotContainsString('sk-abcdefghijklmnop', (string) $audit->meta);
        $this->svc()->capture($this->spec(['title' => 'Clean note', 'body' => 'Nothing secret here.']));
        $this->assertSame(1, DB::table('audit_logs')->where('action', 'memory.secret.redacted')->count());
    }

    public function test_capture_fails_closed_while_a_sync_holds_the_lock(): void
    {
        config(['memory.lock_wait_seconds' => 0]);
        $lock = Cache::lock(MemoryIndexer::LOCK, 60);
        $this->assertTrue($lock->get());
        $this->assertNull($this->svc()->capture($this->spec()));
        $this->assertSame(0, MemoryRecord::count());
        $this->assertSame([], glob($this->root.'/projects/alpha/*.md') ?: []);
        $this->assertSame(1, DB::table('audit_logs')->where('action', 'memory.capture.failed')->count());
        $lock->release();
        $this->assertNotNull($this->svc()->capture($this->spec()));
    }

    public function test_decision_answers_409_while_a_sync_holds_the_lock(): void
    {
        $this->ceo();
        $r = $this->svc()->capture($this->spec(['scope' => 'org']));
        config(['memory.lock_wait_seconds' => 0]);
        $lock = Cache::lock(MemoryIndexer::LOCK, 60);
        $this->assertTrue($lock->get());
        $this->postJson('/api/v1/approvals/'.$r->approval_request_id.'/approve')->assertStatus(409)->assertJsonPath('error.code', 'memory_busy');
        $this->postJson('/api/v1/memory/'.$r->id.'/approve')->assertStatus(409)->assertJsonPath('error.code', 'memory_busy');
        $this->assertSame('pending', ApprovalRequest::find($r->approval_request_id)->status);
        $this->assertStringContainsString('status: proposed', file_get_contents($this->root.'/'.$r->path));
        $lock->release();
        $this->postJson('/api/v1/approvals/'.$r->approval_request_id.'/approve')->assertOk();
    }

    public function test_unresolvable_project_returns_null_and_audits(): void
    {
        $this->assertNull($this->svc()->capture($this->spec(['project_id' => '00000000-0000-0000-0000-000000000000'])));
        $this->assertSame(1, DB::table('audit_logs')->where('action', 'memory.capture.failed')->count());
    }
}
