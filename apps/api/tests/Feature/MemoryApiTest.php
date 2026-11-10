<?php

namespace Tests\Feature;

use App\Models\Department;
use App\Models\Employee;
use App\Models\MemoryRecord;
use App\Models\MemoryUsage;
use App\Models\Project;
use App\Models\User;
use App\Services\Memory\MemoryService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class MemoryApiTest extends TestCase
{
    use RefreshDatabase;

    private string $root;

    protected function setUp(): void
    {
        parent::setUp();
        $this->root = sys_get_temp_dir().DIRECTORY_SEPARATOR.'vault-api-'.uniqid();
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
            if ($f !== '.' && $f !== '..') {
                $this->rm("$d/$f");
            }
        }
        @rmdir($d);
    }

    private function as(string $role): User
    {
        $u = User::factory()->create(['role' => $role]);
        $this->actingAs($u, 'sanctum');

        return $u;
    }

    private function proj(string $key): Project
    {
        return Project::firstOrCreate(['key' => $key], ['name' => $key]);
    }

    private function emp(string $code): Employee
    {
        $d = Department::firstOrCreate(['key' => 'eng'], ['name' => 'Engineering']);

        return Employee::create(['employee_id' => $code, 'name' => $code, 'role' => 'Dev', 'department_id' => $d->id, 'status' => 'active']);
    }

    private function note(array $o = []): MemoryRecord
    {
        $p = $this->proj('alpha');
        $n = app(MemoryService::class)->capture(array_merge([
            'kind' => 'lesson', 'scope' => 'project', 'project_id' => $p->id,
            'title' => 'Cache invalidation', 'body' => 'Always purge the zebra cache after deploy.',
        ], $o));
        $this->assertNotNull($n);

        return $n;
    }

    public function test_unauthenticated_is_401(): void
    {
        $this->getJson('/api/v1/memory')->assertStatus(401);
        $this->postJson('/api/v1/memory', [])->assertStatus(401);
    }

    public function test_list_filters_by_kind_status_project_and_never_leaks_search(): void
    {
        $this->as('ceo');
        $a = $this->note();
        $b = $this->note(['kind' => 'outcome', 'title' => 'Shipped', 'body' => 'It shipped fine.']);
        $beta = $this->proj('beta');
        $c = $this->note(['project_id' => $beta->id, 'title' => 'Beta thing', 'body' => 'Other project text.']);

        $all = $this->getJson('/api/v1/memory')->assertOk();
        $this->assertCount(3, $all->json('data'));
        $this->assertArrayNotHasKey('search', $all->json('data.0'));
        $this->assertEqualsCanonicalizing(
            ['id', 'kind', 'scope', 'scope_id', 'project_key', 'status', 'title', 'body', 'confidence', 'source_refs', 'created_by', 'path', 'approval_request_id', 'broken', 'created_at'],
            array_keys($all->json('data.0'))
        );

        $this->assertSame([$b->id], array_column($this->getJson('/api/v1/memory?kind=outcome')->json('data'), 'id'));
        $this->assertSame([$b->id], array_column($this->getJson('/api/v1/memory?status=unreviewed&kind=outcome')->json('data'), 'id'));
        $byProject = $this->getJson('/api/v1/memory?project=beta')->json('data');
        $this->assertSame([$c->id], array_column($byProject, 'id'));
        $this->assertSame('beta', $byProject[0]['project_key']);
        $this->assertCount(0, $this->getJson('/api/v1/memory?project=nope')->json('data'));
        $this->assertCount(2, $this->getJson('/api/v1/memory?limit=2')->json('data'));
        $this->getJson('/api/v1/memory?kind=bogus')->assertStatus(422);
    }

    public function test_q_finds_body_text_and_survives_hostile_input(): void
    {
        $this->as('viewer');
        $a = $this->note();
        $this->note(['title' => 'Other', 'body' => 'Unrelated words here.']);

        $this->assertSame([$a->id], array_column($this->getJson('/api/v1/memory?q=zebra')->json('data'), 'id'));
        foreach (['', "' OR 1=1 --", '!!&|():*', str_repeat('x', 5000), 'বাংলা'] as $q) {
            $this->getJson('/api/v1/memory?q='.urlencode($q))->assertOk();
        }
    }

    public function test_broken_rows_are_shown_flagged(): void
    {
        $this->as('ceo');
        $n = $this->note();
        $n->update(['broken' => true]);
        config(['memory.sync_ttl_seconds' => 3600]);
        \Illuminate\Support\Facades\Cache::put('memory:index:fresh', 1, 3600);

        $row = $this->getJson('/api/v1/memory')->assertOk()->json('data.0');
        $this->assertTrue($row['broken']);
    }

    public function test_show_includes_usages(): void
    {
        $this->as('ceo');
        $n = $this->note();
        $e = $this->emp('BE-001');
        MemoryUsage::create(['memory_record_id' => $n->id, 'subject_type' => 'task', 'subject_id' => (string) \Illuminate\Support\Str::uuid(), 'employee_id' => $e->id]);

        $r = $this->getJson('/api/v1/memory/'.$n->id)->assertOk();
        $this->assertSame($n->id, $r->json('data.id'));
        $this->assertCount(1, $r->json('data.usages'));
        $this->assertSame(['subject_type', 'subject_id', 'employee_id', 'created_at'], array_keys($r->json('data.usages.0')));
        $this->getJson('/api/v1/memory/'.\Illuminate\Support\Str::uuid())->assertStatus(404);
        $this->getJson('/api/v1/memory/not-a-uuid')->assertStatus(404);
    }

    public function test_staff_cannot_approve_ceo_can_and_double_approve_is_409(): void
    {
        $n = $this->note(['scope' => 'org', 'title' => 'Org wide', 'body' => 'Everyone does this.']);
        $this->assertSame('proposed', $n->status);

        $this->as('viewer');
        $this->postJson("/api/v1/memory/{$n->id}/approve")->assertStatus(403);
        $this->postJson("/api/v1/memory/{$n->id}/reject")->assertStatus(403);
        $this->postJson('/api/v1/memory', [])->assertStatus(403);

        $this->as('ceo');
        $this->postJson("/api/v1/memory/{$n->id}/approve")->assertOk()->assertJsonPath('data.status', 'approved');
        $this->assertSame('approved', $n->fresh()->status);
        $this->postJson("/api/v1/memory/{$n->id}/approve")->assertStatus(409)->assertJsonPath('error.code', 'not_pending');
        $this->postJson("/api/v1/memory/{$n->id}/reject")->assertStatus(409)->assertJsonPath('error.code', 'not_pending');
    }

    public function test_memory_decisions_write_one_generic_approval_audit_on_both_endpoints(): void
    {
        $count = fn (string $action, string $id) => \Illuminate\Support\Facades\DB::table('audit_logs')->where('action', $action)->where('subject_id', $id)->count();
        $a = $this->note(['scope' => 'org', 'title' => 'Org one', 'body' => 'First rule.']);
        $b = $this->note(['scope' => 'org', 'title' => 'Org two different', 'body' => 'Second rule.']);
        $c = $this->note(['scope' => 'org', 'title' => 'Third separate topic', 'body' => 'Third rule.']);
        $this->as('ceo');
        $this->postJson("/api/v1/memory/{$a->id}/approve")->assertOk();
        $this->postJson("/api/v1/memory/{$a->id}/approve")->assertStatus(409);
        $this->postJson("/api/v1/memory/{$b->id}/reject")->assertOk();
        $this->postJson("/api/v1/approvals/{$c->approval_request_id}/approve")->assertOk();
        $this->postJson("/api/v1/approvals/{$c->approval_request_id}/approve")->assertStatus(409);
        $this->assertSame(1, $count('approval.approve', $a->approval_request_id));
        $this->assertSame(1, $count('approval.reject', $b->approval_request_id));
        $this->assertSame(1, $count('approval.approve', $c->approval_request_id));
        $meta = json_decode((string) \Illuminate\Support\Facades\DB::table('audit_logs')->where('action', 'approval.approve')->where('subject_id', $a->approval_request_id)->value('meta'), true);
        $this->assertSame('memory_note', $meta['type']);
    }

    public function test_reject_and_non_proposed_note(): void
    {
        $this->as('ceo');
        $n = $this->note(['scope' => 'org', 'title' => 'Org wide', 'body' => 'Everyone does this.']);
        $this->postJson("/api/v1/memory/{$n->id}/reject")->assertOk()->assertJsonPath('data.status', 'rejected');

        $plain = $this->note(['title' => 'Plain', 'body' => 'plain words']);
        $this->assertSame('unreviewed', $plain->status);
        $this->postJson("/api/v1/memory/{$plain->id}/approve")->assertStatus(409)->assertJsonPath('error.code', 'not_pending');
    }

    public function test_approve_with_missing_file_is_409_note_unavailable(): void
    {
        $this->as('ceo');
        $n = $this->note(['scope' => 'org', 'title' => 'Org wide', 'body' => 'Everyone does this.']);
        @unlink($this->root.DIRECTORY_SEPARATOR.str_replace('/', DIRECTORY_SEPARATOR, $n->path));
        config(['memory.sync_ttl_seconds' => 3600]);
        \Illuminate\Support\Facades\Cache::put('memory:index:fresh', 1, 3600);

        $this->postJson("/api/v1/memory/{$n->id}/approve")->assertStatus(409)->assertJsonPath('error.code', 'note_unavailable');
    }

    public function test_ceo_creates_approved_note(): void
    {
        $this->as('ceo');
        $this->proj('alpha');
        $this->emp('BE-001');

        $r = $this->postJson('/api/v1/memory', ['kind' => 'lesson', 'title' => 'Hand written', 'body' => 'Do it this way.', 'scope' => 'project', 'project' => 'alpha'])
            ->assertStatus(201);
        $this->assertSame('approved', $r->json('data.status'));
        $this->assertSame('alpha', $r->json('data.project_key'));

        $this->postJson('/api/v1/memory', ['kind' => 'decision', 'title' => 'Org rule', 'body' => 'Everyone.', 'scope' => 'org'])
            ->assertStatus(201)->assertJsonPath('data.status', 'approved');
        $this->postJson('/api/v1/memory', ['kind' => 'lesson', 'title' => 'Emp', 'body' => 'Mine.', 'scope' => 'employee', 'employee' => 'BE-001'])
            ->assertStatus(201)->assertJsonPath('data.scope_id', 'BE-001');
    }

    public function test_create_validation(): void
    {
        $this->as('ceo');
        $this->postJson('/api/v1/memory', [])->assertStatus(422);
        $this->postJson('/api/v1/memory', ['kind' => 'x', 'title' => 't', 'body' => 'b', 'scope' => 'org'])->assertStatus(422);
        $this->postJson('/api/v1/memory', ['kind' => 'lesson', 'title' => 't', 'body' => 'b', 'scope' => 'galaxy'])->assertStatus(422);
        $this->postJson('/api/v1/memory', ['kind' => 'lesson', 'title' => 't', 'body' => 'b', 'scope' => 'project'])->assertStatus(422);
        $this->postJson('/api/v1/memory', ['kind' => 'lesson', 'title' => 't', 'body' => 'b', 'scope' => 'project', 'project' => 'missing'])->assertStatus(422)->assertJsonPath('error.details.project.0', 'Unknown project.');
        $this->postJson('/api/v1/memory', ['kind' => 'lesson', 'title' => 't', 'body' => 'b', 'scope' => 'employee', 'employee' => 'ZZ-999'])->assertStatus(422);
        $this->postJson('/api/v1/memory', ['kind' => 'lesson', 'title' => '../../x', 'body' => 'b', 'scope' => 'project', 'project' => '../../etc'])->assertStatus(422);
    }

    public function test_meeting_report_json_exposes_lessons(): void
    {
        $r = new \App\Models\MeetingReport(['lessons' => null]);
        $this->assertSame([], $r->toApi()['lessons']);
        $r = new \App\Models\MeetingReport(['lessons' => [['title' => 'A', 'body' => 'B']]]);
        $this->assertSame([['title' => 'A', 'body' => 'B']], $r->toApi()['lessons']);
    }
}

