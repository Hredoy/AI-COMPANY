<?php

namespace Tests\Feature;

use App\Models\Department;
use App\Models\Employee;
use App\Models\User;
use App\Services\OrgGraph;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Validation\ValidationException;
use Tests\TestCase;

class DepartmentTest extends TestCase
{
    use RefreshDatabase;

    private function as(string $role): User
    {
        $u = User::factory()->create(['role' => $role]);
        $this->actingAs($u, 'sanctum');
        return $u;
    }

    private function emp(string $id, Department $d, ?Employee $manager = null, string $status = 'active'): Employee
    {
        return Employee::create(['employee_id' => $id, 'name' => $id, 'role' => 'Engineer', 'department_id' => $d->id,
            'seniority' => 'mid', 'status' => $status, 'manager_id' => $manager?->id]);
    }

    public function test_ceo_can_create_department(): void
    {
        $this->as('ceo');
        $this->postJson('/api/v1/departments', ['key' => 'marketing', 'name' => 'Marketing'])
            ->assertCreated()->assertJsonPath('data.key', 'marketing');
        $this->assertDatabaseHas('departments', ['key' => 'marketing', 'status' => 'active']);
    }

    public function test_viewer_cannot_create_department_403_audited(): void
    {
        $u = $this->as('viewer');
        $this->postJson('/api/v1/departments', ['key' => 'x', 'name' => 'X'])->assertStatus(403);
        $this->assertDatabaseHas('audit_logs', ['actor_id' => $u->id, 'outcome' => 'denied']);
        $this->assertDatabaseMissing('departments', ['key' => 'x']);
    }

    public function test_duplicate_department_key_returns_422(): void
    {
        $this->as('ceo');
        Department::create(['key' => 'qa', 'name' => 'QA']);
        $this->postJson('/api/v1/departments', ['key' => 'qa', 'name' => 'QA2'])->assertStatus(422);
    }

    public function test_deactivating_department_with_active_employees_returns_409(): void
    {
        $this->as('ceo');
        $d = Department::create(['key' => 'eng', 'name' => 'Engineering']);
        $this->emp('BE-001', $d);
        $this->patchJson("/api/v1/departments/{$d->id}", ['status' => 'inactive'])->assertStatus(409)
            ->assertJsonPath('error.code', 'department_has_active_employees');
        $this->assertSame('active', $d->fresh()->status);
    }

    public function test_deactivating_empty_department_succeeds(): void
    {
        $this->as('ceo');
        $d = Department::create(['key' => 'legal', 'name' => 'Legal']);
        $this->patchJson("/api/v1/departments/{$d->id}", ['status' => 'inactive'])->assertOk();
    }

    public function test_reporting_line_cycle_rejected_422(): void
    {
        $this->as('ceo');
        $d = Department::create(['key' => 'eng', 'name' => 'Engineering']);
        $a = $this->emp('SE-001', $d);
        $b = $this->emp('BE-001', $d, $a);
        $this->patchJson("/api/v1/employees/{$a->id}/manager", ['manager_id' => $b->id])->assertStatus(422);
        $this->assertNull($a->fresh()->manager_id);
    }

    public function test_employee_cannot_report_to_self(): void
    {
        $d = Department::create(['key' => 'eng', 'name' => 'Engineering']);
        $a = $this->emp('SE-001', $d);
        $this->expectException(ValidationException::class);
        OrgGraph::assertNoCycle($a->id, $a->id);
    }

    public function test_valid_reporting_line_is_saved(): void
    {
        $this->as('ceo');
        $d = Department::create(['key' => 'eng', 'name' => 'Engineering']);
        $a = $this->emp('SE-001', $d);
        $b = $this->emp('BE-001', $d);
        $this->patchJson("/api/v1/employees/{$b->id}/manager", ['manager_id' => $a->id])->assertOk();
        $this->assertSame($a->id, $b->fresh()->manager_id);
    }
}
