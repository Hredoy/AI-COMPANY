<?php

namespace Tests\Feature;

use App\Models\Department;
use App\Models\Employee;
use App\Models\EmployeePrompt;
use App\Models\User;
use App\Services\EmployeeIdGenerator;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class EmployeeTest extends TestCase
{
    use RefreshDatabase;

    private function as(string $role): User
    {
        $u = User::factory()->create(['role' => $role]);
        $this->actingAs($u, 'sanctum');
        return $u;
    }

    private function emp(string $id = 'BE-001'): Employee
    {
        $d = Department::firstOrCreate(['key' => 'eng'], ['name' => 'Engineering']);
        $e = Employee::create(['employee_id' => $id, 'name' => $id, 'role' => 'Backend Developer', 'department_id' => $d->id, 'status' => 'active']);
        EmployeePrompt::create(['employee_id' => $e->id, 'version' => 1, 'prompt' => 'v1 prompt', 'status' => 'approved']);
        return $e;
    }

    public function test_next_id_increments_per_prefix(): void
    {
        $this->assertSame('BE-001', DB::transaction(fn () => EmployeeIdGenerator::next('BE')));
        $this->emp('BE-001');
        $this->emp('BE-002');
        $this->emp('FE-007');
        $this->assertSame('BE-003', DB::transaction(fn () => EmployeeIdGenerator::next('BE')));
        $this->assertSame('FE-008', DB::transaction(fn () => EmployeeIdGenerator::next('FE')));
    }

    public function test_id_generation_holds_a_lock_against_other_sessions(): void
    {
        DB::transaction(function () {
            EmployeeIdGenerator::next('BE');
            $c = config('database.connections.pgsql');
            $pdo = new \PDO("pgsql:host={$c['host']};port={$c['port']};dbname={$c['database']}", $c['username'], $c['password']);
            $pdo->beginTransaction();
            $got = $pdo->query("select pg_try_advisory_xact_lock(hashtext('employee-id:BE'))")->fetchColumn();
            $pdo->rollBack();
            $this->assertFalse((bool) $got, 'a second session must not obtain the BE id lock while the first transaction is open');
        });
    }

    public function test_next_id_outside_transaction_is_refused(): void
    {
        // RefreshDatabase wraps tests in a transaction; simulate "no transaction" by checking the guard directly.
        $this->expectException(\LogicException::class);
        EmployeeIdGenerator::guard(0);
    }

    public function test_prompt_change_creates_proposed_version_and_leaves_active_unchanged(): void
    {
        $this->as('ceo');
        $e = $this->emp();
        $this->patchJson("/api/v1/employees/{$e->id}/prompt", ['prompt' => 'v2 prompt'])->assertCreated()
            ->assertJsonPath('data.version', 2)->assertJsonPath('data.status', 'proposed');
        $this->getJson("/api/v1/employees/{$e->id}")->assertOk()->assertJsonPath('data.active_prompt.prompt', 'v1 prompt');
    }

    public function test_viewer_cannot_propose_prompt_change(): void
    {
        $u = $this->as('viewer');
        $e = $this->emp();
        $this->patchJson("/api/v1/employees/{$e->id}/prompt", ['prompt' => 'evil'])->assertStatus(403);
        $this->assertDatabaseCount('employee_prompts', 1);
        $this->assertDatabaseHas('audit_logs', ['actor_id' => $u->id, 'outcome' => 'denied']);
    }

    public function test_only_ceo_can_approve_prompt_and_it_becomes_active(): void
    {
        $this->as('admin');
        $e = $this->emp();
        $this->patchJson("/api/v1/employees/{$e->id}/prompt", ['prompt' => 'v2 prompt'])->assertCreated();
        $this->postJson("/api/v1/employees/{$e->id}/prompt/2/approve")->assertStatus(403);
        $this->as('ceo');
        $this->postJson("/api/v1/employees/{$e->id}/prompt/2/approve")->assertOk();
        $this->getJson("/api/v1/employees/{$e->id}")->assertJsonPath('data.active_prompt.prompt', 'v2 prompt');
        $this->assertDatabaseHas('employee_prompts', ['employee_id' => $e->id, 'version' => 1, 'status' => 'superseded']);
    }

    public function test_approving_a_missing_or_already_approved_version_fails(): void
    {
        $this->as('ceo');
        $e = $this->emp();
        $this->postJson("/api/v1/employees/{$e->id}/prompt/9/approve")->assertStatus(404);
        $this->postJson("/api/v1/employees/{$e->id}/prompt/1/approve")->assertStatus(409);
    }

    public function test_empty_prompt_is_rejected(): void
    {
        $this->as('ceo');
        $e = $this->emp();
        $this->patchJson("/api/v1/employees/{$e->id}/prompt", ['prompt' => ''])->assertStatus(422);
    }
}
