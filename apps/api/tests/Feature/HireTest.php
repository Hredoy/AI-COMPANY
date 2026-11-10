<?php

namespace Tests\Feature;

use App\Models\Department;
use App\Models\Employee;
use App\Models\EmployeeTemplate;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class HireTest extends TestCase
{
    use RefreshDatabase;

    private function as(string $role): User
    {
        $u = User::factory()->create(['role' => $role]);
        $this->actingAs($u, 'sanctum');
        return $u;
    }

    private function template(): EmployeeTemplate
    {
        Department::firstOrCreate(['key' => 'marketing'], ['name' => 'Marketing']);
        return EmployeeTemplate::firstOrCreate(['key' => 'seo-specialist'], [
            'role' => 'SEO Specialist', 'department_key' => 'marketing', 'id_prefix' => 'SEO', 'default_seniority' => 'senior',
            'job_description' => 'Owns technical SEO and keyword strategy.',
            'default_skills' => ['technical SEO', 'keyword research', 'content strategy', 'Google Analytics'],
            'default_tools' => ['search-console', 'analytics'], 'kpis' => ['organic sessions', 'ranking coverage'],
            'model_profile' => 'standard', 'permission_profile' => 'marketing-standard', 'est_monthly_cost_cents' => 4000,
            'system_prompt' => 'You are an SEO specialist.',
        ]);
    }

    public function test_hire_creates_pending_employee_and_approval(): void
    {
        $this->as('ceo');
        $this->template();
        $r = $this->postJson('/api/v1/employees/hire', ['template_key' => 'seo-specialist', 'name' => 'Placeholder One'])->assertCreated();
        $r->assertJsonPath('data.status', 'pending')->assertJsonPath('data.type', 'hire')
            ->assertJsonPath('data.payload.employee_id', 'SEO-001')
            ->assertJsonPath('data.payload.model_profile', 'standard')
            ->assertJsonStructure(['data' => ['payload' => ['job_description', 'skills', 'tools', 'kpis', 'est_monthly_cost_cents']]]);
        $this->assertDatabaseHas('employees', ['employee_id' => 'SEO-001', 'status' => 'pending']);
    }

    public function test_employee_inactive_until_ceo_approves(): void
    {
        $this->as('ceo');
        $this->template();
        $id = $this->postJson('/api/v1/employees/hire', ['template_key' => 'seo-specialist'])->json('data.id');
        $e = Employee::where('employee_id', 'SEO-001')->first();
        $this->assertSame('pending', $e->status);
        $this->postJson("/api/v1/approvals/$id/approve")->assertOk();
        $this->assertSame('active', $e->fresh()->status);
        $this->getJson("/api/v1/employees/{$e->id}")->assertJsonPath('data.active_prompt.prompt', 'You are an SEO specialist.');
    }

    public function test_non_ceo_approve_returns_403_audited(): void
    {
        $this->as('ceo');
        $this->template();
        $id = $this->postJson('/api/v1/employees/hire', ['template_key' => 'seo-specialist'])->json('data.id');
        $admin = $this->as('admin');
        $this->postJson("/api/v1/approvals/$id/approve")->assertStatus(403);
        $this->assertDatabaseHas('audit_logs', ['actor_id' => $admin->id, 'outcome' => 'denied']);
        $this->assertSame('pending', Employee::where('employee_id', 'SEO-001')->value('status'));
    }

    public function test_approving_twice_creates_one_employee(): void
    {
        $this->as('ceo');
        $this->template();
        $id = $this->postJson('/api/v1/employees/hire', ['template_key' => 'seo-specialist'])->json('data.id');
        $this->postJson("/api/v1/approvals/$id/approve")->assertOk();
        $this->postJson("/api/v1/approvals/$id/approve")->assertOk();
        $this->assertSame(1, Employee::where('role', 'SEO Specialist')->count());
        $this->assertSame(1, \DB::table('employee_prompts')->where('status', 'approved')->count());
    }

    public function test_rejected_hire_stays_inactive_and_cannot_be_approved_later(): void
    {
        $this->as('ceo');
        $this->template();
        $id = $this->postJson('/api/v1/employees/hire', ['template_key' => 'seo-specialist'])->json('data.id');
        $this->postJson("/api/v1/approvals/$id/reject")->assertOk();
        $this->assertSame('inactive', Employee::where('employee_id', 'SEO-001')->value('status'));
        $this->postJson("/api/v1/approvals/$id/approve")->assertStatus(409);
    }

    public function test_two_hires_get_distinct_ids(): void
    {
        $this->as('ceo');
        $this->template();
        $this->postJson('/api/v1/employees/hire', ['template_key' => 'seo-specialist'])->assertCreated();
        $this->postJson('/api/v1/employees/hire', ['template_key' => 'seo-specialist'])->assertCreated();
        $this->assertEqualsCanonicalizing(['SEO-001', 'SEO-002'], Employee::pluck('employee_id')->all());
    }

    public function test_a_concurrent_hire_with_the_same_key_gets_the_winner_not_a_500(): void
    {
        $this->as('ceo');
        $this->template();
        $winner = null;
        // Simulates the other request committing after our idempotency lookup but before our own insert.
        \Illuminate\Support\Facades\DB::listen(function ($q) use (&$winner) {
            if ($winner === null && str_contains($q->sql, 'employee_templates')) {
                $winner = \App\Models\ApprovalRequest::create([
                    'type' => 'hire', 'status' => 'pending', 'subject_id' => (string) \Illuminate\Support\Str::uuid(), 'requested_by_type' => 'user',
                    'idempotency_key' => 'race-1', 'payload' => ['employee_id' => 'SEO-999'],
                ]);
            }
        });

        $r = $this->postJson('/api/v1/employees/hire', ['template_key' => 'seo-specialist', 'idempotency_key' => 'race-1']);

        $this->assertContains($r->status(), [200, 201], 'not a 500: '.substr($r->getContent(), 0, 400));
        $this->assertSame($winner->id, $r->json('data.id'));
        $this->assertSame(1, \App\Models\ApprovalRequest::where('idempotency_key', 'race-1')->count());
        $this->assertSame(0, \App\Models\Employee::where('status', 'pending')->count(), 'the loser leaves no orphan employee behind');
    }

    public function test_same_idempotency_key_returns_same_request_and_one_employee(): void
    {
        $this->as('ceo');
        $this->template();
        $a = $this->postJson('/api/v1/employees/hire', ['template_key' => 'seo-specialist', 'idempotency_key' => 'k-1'])->assertCreated()->json('data.id');
        $b = $this->postJson('/api/v1/employees/hire', ['template_key' => 'seo-specialist', 'idempotency_key' => 'k-1'])->assertOk()->json('data.id');
        $this->assertSame($a, $b);
        $this->assertSame(1, Employee::count());
    }

    public function test_unknown_template_returns_422_and_creates_nothing(): void
    {
        $this->as('ceo');
        $this->postJson('/api/v1/employees/hire', ['template_key' => 'nope'])->assertStatus(422);
        $this->assertSame(0, Employee::count());
    }

    public function test_viewer_cannot_hire(): void
    {
        $this->as('viewer');
        $this->template();
        $this->postJson('/api/v1/employees/hire', ['template_key' => 'seo-specialist'])->assertStatus(403);
        $this->assertSame(0, Employee::count());
    }
}
