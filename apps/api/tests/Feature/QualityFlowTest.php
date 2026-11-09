<?php

namespace Tests\Feature;

use App\Models\Finding;
use App\Models\Project;
use App\Models\Task;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class QualityFlowTest extends TestCase
{
    use RefreshDatabase;

    private function as(string $role): User
    {
        $u = User::factory()->create(['role' => $role]);
        $this->actingAs($u, 'sanctum');

        return $u;
    }

    private function task(string $status): Task
    {
        $p = Project::firstOrCreate(['key' => 'ERP'], ['name' => 'ERP']);

        return Task::create(['project_id' => $p->id, 'origin' => 'api', 'title' => 'T', 'task_class' => 'coding', 'priority' => 3, 'status' => $status, 'fingerprint' => sha1(uniqid())]);
    }

    private function addFinding(Task $t, string $severity = 'critical', string $stage = 'qa', string $title = 'Broken thing')
    {
        return $this->postJson("/api/v1/tasks/{$t->id}/findings", ['stage' => $stage, 'severity' => $severity, 'title' => $title, 'detail' => 'x']);
    }

    public function test_manager_advances_through_stages_and_ceo_approves_done(): void
    {
        $t = $this->task('in_review');
        $this->as('manager');
        foreach (['qa', 'security_review', 'awaiting_approval'] as $s) {
            $this->postJson("/api/v1/tasks/{$t->id}/advance")->assertOk()->assertJsonPath('data.status', $s);
        }
        $this->as('ceo');
        $this->postJson("/api/v1/tasks/{$t->id}/approve")->assertOk()->assertJsonPath('data.status', 'done');
        $this->assertSame(4, DB::table('task_events')->where('task_id', $t->id)->whereIn('to_status', ['qa', 'security_review', 'awaiting_approval', 'done'])->count());
        $this->assertDatabaseHas('audit_logs', ['action' => 'task.advance']);
        $this->assertDatabaseHas('audit_logs', ['action' => 'task.approve']);
    }

    public function test_critical_finding_blocks_advance_and_approve_with_409_release_blocked_listing_it(): void
    {
        $t = $this->task('qa');
        $this->as('manager');
        $id = $this->addFinding($t)->assertCreated()->json('data.id');
        $this->postJson("/api/v1/tasks/{$t->id}/advance")->assertStatus(409)
            ->assertJsonPath('error.code', 'release_blocked')->assertJsonPath('error.details.findings.0.id', $id);
        $t2 = $this->task('awaiting_approval');
        $this->addFinding($t2, 'high', 'security')->assertCreated();
        $this->as('ceo');
        $this->postJson("/api/v1/tasks/{$t2->id}/approve")->assertStatus(409)->assertJsonPath('error.code', 'release_blocked');
        $this->assertSame('awaiting_approval', $t2->fresh()->status);
    }

    public function test_waive_by_ceo_unblocks_and_manager_cannot_waive_403(): void
    {
        $t = $this->task('qa');
        $this->as('manager');
        $id = $this->addFinding($t)->json('data.id');
        $this->postJson("/api/v1/findings/$id/waive", ['reason' => 'ok'])->assertForbidden();
        $ceo = $this->as('ceo');
        $this->postJson("/api/v1/findings/$id/waive", ['reason' => 'accepted risk'])->assertOk()->assertJsonPath('data.status', 'waived');
        $this->postJson("/api/v1/findings/$id/waive", ['reason' => 'accepted risk'])->assertOk();
        $this->postJson("/api/v1/tasks/{$t->id}/advance")->assertOk();
        $f = Finding::find($id);
        $this->assertSame('accepted risk', $f->waive_reason);
        $this->assertSame($ceo->id, $f->waived_by);
    }

    public function test_viewer_cannot_add_fix_advance_or_approve_403(): void
    {
        $t = $this->task('qa');
        $f = Finding::create(['task_id' => $t->id, 'stage' => 'qa', 'severity' => 'low', 'title' => 'x', 'detail' => '', 'status' => 'open', 'source' => 'human']);
        $this->as('viewer');
        $this->addFinding($t)->assertForbidden();
        $this->postJson("/api/v1/findings/{$f->id}/fix")->assertForbidden();
        $this->postJson("/api/v1/tasks/{$t->id}/advance")->assertForbidden();
        $this->postJson("/api/v1/tasks/{$t->id}/approve")->assertForbidden();
        $this->getJson("/api/v1/tasks/{$t->id}/findings")->assertOk();
    }

    public function test_advance_from_wrong_status_409(): void
    {
        $t = $this->task('running');
        $this->as('manager');
        $this->postJson("/api/v1/tasks/{$t->id}/advance")->assertStatus(409)->assertJsonPath('error.code', 'invalid_transition');
    }

    public function test_approve_twice_is_409_not_500(): void
    {
        $t = $this->task('awaiting_approval');
        $this->as('ceo');
        $this->postJson("/api/v1/tasks/{$t->id}/approve")->assertOk();
        $this->postJson("/api/v1/tasks/{$t->id}/approve")->assertStatus(409);
    }

    public function test_findings_list_returns_blocking(): void
    {
        $t = $this->task('qa');
        $this->as('manager');
        $this->addFinding($t, 'critical')->assertCreated();
        $this->addFinding($t, 'low', 'qa', 'Minor')->assertCreated();
        $this->getJson("/api/v1/tasks/{$t->id}/findings")->assertOk()
            ->assertJsonCount(2, 'data')->assertJsonCount(1, 'blocking');
        $this->getJson("/api/v1/tasks/{$t->id}")->assertJsonPath('data.findings_open.critical', 1)->assertJsonPath('data.findings_open.total', 2);
    }

    public function test_validation_errors_422_with_details(): void
    {
        $t = $this->task('qa');
        $this->as('manager');
        $this->postJson("/api/v1/tasks/{$t->id}/findings", ['stage' => 'qa', 'severity' => 'nuclear', 'title' => 'x'])->assertStatus(422)->assertJsonPath('error.code', 'validation_failed')->assertJsonStructure(['error' => ['details' => ['severity']]]);
        $this->postJson("/api/v1/tasks/{$t->id}/findings", ['stage' => 'dev', 'severity' => 'low', 'title' => 'x'])->assertStatus(422)->assertJsonPath('error.code', 'validation_failed')->assertJsonStructure(['error' => ['details' => ['stage']]]);
        $this->postJson("/api/v1/tasks/{$t->id}/findings", ['stage' => 'qa', 'severity' => 'low', 'title' => ''])->assertStatus(422)->assertJsonPath('error.code', 'validation_failed')->assertJsonStructure(['error' => ['details' => ['title']]]);
    }

    public function test_waive_requires_reason_422(): void
    {
        $t = $this->task('qa');
        $f = Finding::create(['task_id' => $t->id, 'stage' => 'qa', 'severity' => 'high', 'title' => 'x', 'detail' => '', 'status' => 'open', 'source' => 'human']);
        $this->as('ceo');
        $this->postJson("/api/v1/findings/{$f->id}/waive", [])->assertStatus(422)->assertJsonPath('error.code', 'validation_failed')->assertJsonStructure(['error' => ['details' => ['reason']]]);
        $this->postJson("/api/v1/findings/{$f->id}/waive", ['reason' => str_repeat('a', 501)])->assertStatus(422);
    }

    public function test_fix_and_waive_only_apply_to_open_findings(): void
    {
        $t = $this->task('qa');
        $this->as('ceo');
        $id = $this->addFinding($t)->json('data.id');
        $this->postJson("/api/v1/findings/$id/fix")->assertOk()->assertJsonPath('data.status', 'fixed');
        $this->postJson("/api/v1/findings/$id/fix")->assertStatus(409)->assertJsonPath('error.code', 'invalid_state');
        $this->postJson("/api/v1/findings/$id/waive", ['reason' => 'r'])->assertStatus(409)->assertJsonPath('error.code', 'invalid_state');
    }

    public function test_advance_with_stale_from_status_409_and_does_not_skip_a_stage(): void
    {
        $t = $this->task('in_review');
        $this->as('manager');
        $this->postJson("/api/v1/tasks/{$t->id}/advance", ['from' => 'in_review'])->assertOk()->assertJsonPath('data.status', 'qa');
        $this->postJson("/api/v1/tasks/{$t->id}/advance", ['from' => 'in_review'])->assertStatus(409)->assertJsonPath('error.code', 'invalid_transition');
        $this->assertSame('qa', $t->fresh()->status);
    }

    public function test_findings_list_is_capped_at_200_newest_first(): void
    {
        $t = $this->task('qa');
        $this->as('manager');
        $rows = [];
        for ($i = 0; $i < 205; $i++) {
            $rows[] = ['id' => (string) \Illuminate\Support\Str::uuid(), 'task_id' => $t->id, 'stage' => 'qa', 'severity' => 'low', 'title' => "f$i", 'detail' => '', 'status' => 'open', 'source' => 'human', 'created_at' => now()->addSeconds($i), 'updated_at' => now()];
        }
        DB::table('findings')->insert($rows);
        $r = $this->getJson("/api/v1/tasks/{$t->id}/findings")->assertOk();
        $this->assertCount(200, $r->json('data'));
        $this->assertSame('f204', $r->json('data.0.title'));
    }
}
