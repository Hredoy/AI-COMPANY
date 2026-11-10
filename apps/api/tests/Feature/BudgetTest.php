<?php

namespace Tests\Feature;

use App\Models\Project;
use App\Models\ProjectBudget;
use App\Models\User;
use App\Services\BudgetService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class BudgetTest extends TestCase
{
    use RefreshDatabase;

    private function as(string $role): User
    {
        $u = User::factory()->create(['role' => $role]);
        $this->actingAs($u, 'sanctum');
        return $u;
    }

    private function project(int $limit = 1000, array $opts = []): Project
    {
        $p = Project::create(['key' => 'ERP'.random_int(100, 999), 'name' => 'ERP']);
        ProjectBudget::create(['project_id' => $p->id, 'limit_cents' => $limit] + $opts);
        return $p;
    }

    private function svc(): BudgetService
    {
        return app(BudgetService::class);
    }

    public function test_can_start_false_exactly_at_limit_true_one_cent_below(): void
    {
        $p = $this->project(1000);
        $this->svc()->record($p, 999, 'k1');
        $this->assertTrue($this->svc()->canStart($p));
        $this->svc()->record($p, 1, 'k2');
        $this->assertFalse($this->svc()->canStart($p));
    }

    public function test_exceeding_records_audit_once_and_blocks(): void
    {
        $p = $this->project(1000);
        $this->svc()->record($p, 1200, 'k1');
        $this->svc()->record($p, 100, 'k2');
        $this->assertSame(1, DB::table('audit_logs')->where('action', 'budget.exceeded')->count());
        $this->assertFalse($this->svc()->canStart($p));
    }

    public function test_alert_recorded_once_when_threshold_crossed(): void
    {
        $p = $this->project(1000, ['alert_threshold_pct' => 80]);
        $this->svc()->record($p, 700, 'k1');
        $this->assertSame(0, DB::table('audit_logs')->where('action', 'budget.alert')->count());
        $this->svc()->record($p, 100, 'k2');
        $this->svc()->record($p, 50, 'k3');
        $this->assertSame(1, DB::table('audit_logs')->where('action', 'budget.alert')->count());
    }

    public function test_same_idempotency_key_counts_once(): void
    {
        $p = $this->project(1000);
        $this->svc()->record($p, 300, 'dup');
        $this->svc()->record($p, 300, 'dup');
        $this->assertSame(300, (int) ProjectBudget::where('project_id', $p->id)->value('spent_cents'));
    }

    public function test_stale_model_does_not_cause_lost_updates(): void
    {
        $p = $this->project(10000);
        $stale = ProjectBudget::where('project_id', $p->id)->first();
        $this->svc()->record($p, 100, 'a');
        $this->svc()->record($p, 100, 'b');
        $this->assertSame(0, $stale->spent_cents);
        $this->assertSame(200, (int) ProjectBudget::where('project_id', $p->id)->value('spent_cents'));
    }

    public function test_pause_on_exceed_false_does_not_block(): void
    {
        $p = $this->project(1000, ['pause_on_exceed' => false]);
        $this->svc()->record($p, 5000, 'k');
        $this->assertTrue($this->svc()->canStart($p));
    }

    public function test_project_without_budget_is_not_blocked(): void
    {
        $p = Project::create(['key' => 'NOB', 'name' => 'No budget']);
        $this->assertTrue($this->svc()->canStart($p));
    }

    public function test_admin_increase_above_threshold_creates_approval_not_change(): void
    {
        $this->as('ceo');
        $p = $this->project(1000, ['increase_threshold_pct' => 10]);
        $this->as('admin');
        $this->putJson("/api/v1/projects/{$p->id}/budget", ['limit_cents' => 1500])->assertStatus(202)->assertJsonPath('approval.type', 'budget_increase');
        $this->assertSame(1000, (int) ProjectBudget::where('project_id', $p->id)->value('limit_cents'));
        $this->assertDatabaseHas('approval_requests', ['type' => 'budget_increase', 'status' => 'pending']);
    }

    public function test_admin_increase_within_threshold_applies(): void
    {
        $p = $this->project(1000, ['increase_threshold_pct' => 10]);
        $this->as('admin');
        $this->putJson("/api/v1/projects/{$p->id}/budget", ['limit_cents' => 1100])->assertOk();
        $this->assertSame(1100, (int) ProjectBudget::where('project_id', $p->id)->value('limit_cents'));
    }

    public function test_ceo_increase_applies_directly(): void
    {
        $p = $this->project(1000);
        $this->as('ceo');
        $this->putJson("/api/v1/projects/{$p->id}/budget", ['limit_cents' => 5000])->assertOk();
        $this->assertSame(5000, (int) ProjectBudget::where('project_id', $p->id)->value('limit_cents'));
    }

    public function test_ceo_approving_budget_increase_applies_it_once(): void
    {
        $p = $this->project(1000);
        $this->as('admin');
        $id = $this->putJson("/api/v1/projects/{$p->id}/budget", ['limit_cents' => 1500])->json('approval.id');
        $this->as('ceo');
        $this->postJson("/api/v1/approvals/$id/approve")->assertOk();
        $this->postJson("/api/v1/approvals/$id/approve")->assertOk();
        $this->assertSame(1500, (int) ProjectBudget::where('project_id', $p->id)->value('limit_cents'));
    }

    public function test_budget_decisions_write_one_generic_approval_audit(): void
    {
        $p = $this->project(1000);
        $this->as('admin');
        $a = $this->putJson("/api/v1/projects/{$p->id}/budget", ['limit_cents' => 1500])->json('approval.id');
        $this->as('ceo');
        $this->postJson("/api/v1/approvals/$a/approve")->assertOk();
        $this->postJson("/api/v1/approvals/$a/approve")->assertOk();
        $this->as('admin');
        $b = $this->putJson("/api/v1/projects/{$p->id}/budget", ['limit_cents' => 3000])->json('approval.id');
        $this->as('ceo');
        $this->postJson("/api/v1/approvals/$b/reject")->assertOk();
        $this->postJson("/api/v1/approvals/$b/reject")->assertOk();
        $rows = fn (string $action, string $id) => \Illuminate\Support\Facades\DB::table('audit_logs')->where('action', $action)->where('subject_id', $id)->get();
        $this->assertCount(1, $rows('approval.approve', $a));
        $this->assertCount(1, $rows('approval.reject', $b));
        $this->assertSame('budget_increase', json_decode($rows('approval.approve', $a)[0]->meta, true)['type']);
    }

    public function test_rejected_budget_increase_changes_nothing(): void
    {
        $p = $this->project(1000);
        $this->as('admin');
        $id = $this->putJson("/api/v1/projects/{$p->id}/budget", ['limit_cents' => 1500])->json('approval.id');
        $this->as('ceo');
        $this->postJson("/api/v1/approvals/$id/reject")->assertOk();
        $this->assertSame(1000, (int) ProjectBudget::where('project_id', $p->id)->value('limit_cents'));
    }

    public function test_spend_endpoint_validates_and_get_reports_can_start(): void
    {
        $this->as('ceo');
        $p = $this->project(1000);
        $this->postJson("/api/v1/projects/{$p->id}/budget/spend", ['cents' => 0, 'idempotency_key' => 'x'])->assertStatus(422);
        $this->postJson("/api/v1/projects/{$p->id}/budget/spend", ['cents' => 1000, 'idempotency_key' => 'x'])->assertOk();
        $this->getJson("/api/v1/projects/{$p->id}/budget")->assertOk()
            ->assertJsonPath('data.spent_cents', 1000)->assertJsonPath('data.remaining_cents', 0)->assertJsonPath('data.can_start', false);
    }

    public function test_viewer_cannot_set_budget(): void
    {
        $p = Project::create(['key' => 'V1', 'name' => 'v']);
        $this->as('viewer');
        $this->putJson("/api/v1/projects/{$p->id}/budget", ['limit_cents' => 100])->assertStatus(403);
    }
}
