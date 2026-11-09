<?php

namespace Tests\Feature;

use App\Models\Department;
use App\Models\Employee;
use App\Models\Project;
use App\Models\User;
use App\Services\ProjectAccess;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class ProjectAccessTest extends TestCase
{
    use RefreshDatabase;

    private function as(string $role): User
    {
        $u = User::factory()->create(['role' => $role]);
        $this->actingAs($u, 'sanctum');
        return $u;
    }

    private function emp(string $id, string $status = 'active'): Employee
    {
        $d = Department::firstOrCreate(['key' => 'eng'], ['name' => 'Engineering']);
        return Employee::create(['employee_id' => $id, 'name' => $id, 'role' => 'Dev', 'department_id' => $d->id, 'status' => $status]);
    }

    public function test_member_is_allowed(): void
    {
        $this->as('ceo');
        $p = Project::create(['key' => 'ERP', 'name' => 'ERP']);
        $e = $this->emp('BE-001');
        $this->putJson("/api/v1/projects/{$p->id}/members/{$e->id}", ['role' => 'contributor'])->assertOk();
        $this->getJson("/api/v1/projects/{$p->id}/access/{$e->id}")->assertOk()->assertExactJson(['allowed' => true]);
        $this->assertTrue(ProjectAccess::check($e, $p));
    }

    public function test_non_member_denied_and_audited(): void
    {
        $u = $this->as('manager');
        $p = Project::create(['key' => 'HRM', 'name' => 'HRM']);
        $e = $this->emp('FE-001');
        $this->getJson("/api/v1/projects/{$p->id}/access/{$e->id}")->assertOk()->assertExactJson(['allowed' => false]);
        $this->assertDatabaseHas('audit_logs', ['action' => 'project.access.denied', 'outcome' => 'denied', 'subject_id' => $p->id, 'actor_id' => $u->id]);
    }

    public function test_member_of_one_project_is_denied_on_another(): void
    {
        $this->as('ceo');
        $a = Project::create(['key' => 'AAA', 'name' => 'A']);
        $b = Project::create(['key' => 'BBB', 'name' => 'B']);
        $e = $this->emp('BE-001');
        $this->putJson("/api/v1/projects/{$a->id}/members/{$e->id}", [])->assertOk();
        $this->assertTrue(ProjectAccess::check($e, $a));
        $this->assertFalse(ProjectAccess::check($e, $b));
    }

    public function test_pending_or_inactive_employee_denied_even_if_member(): void
    {
        $this->as('ceo');
        $p = Project::create(['key' => 'ERP', 'name' => 'ERP']);
        foreach (['pending', 'inactive'] as $i => $status) {
            $e = $this->emp("X-00$i", $status);
            $this->putJson("/api/v1/projects/{$p->id}/members/{$e->id}", [])->assertOk();
            $this->assertFalse(ProjectAccess::check($e, $p), $status);
        }
    }

    public function test_removing_member_revokes_access(): void
    {
        $this->as('ceo');
        $p = Project::create(['key' => 'ERP', 'name' => 'ERP']);
        $e = $this->emp('BE-001');
        $this->putJson("/api/v1/projects/{$p->id}/members/{$e->id}", [])->assertOk();
        $this->deleteJson("/api/v1/projects/{$p->id}/members/{$e->id}")->assertNoContent();
        $this->assertFalse(ProjectAccess::check($e, $p));
    }

    public function test_adding_the_same_member_twice_keeps_one_row_and_updates_role(): void
    {
        $this->as('ceo');
        $p = Project::create(['key' => 'ERP', 'name' => 'ERP']);
        $e = $this->emp('BE-001');
        $this->putJson("/api/v1/projects/{$p->id}/members/{$e->id}", ['role' => 'contributor'])->assertOk();
        $this->putJson("/api/v1/projects/{$p->id}/members/{$e->id}", ['role' => 'lead'])->assertOk();
        $this->assertDatabaseCount('project_members', 1);
        $this->assertDatabaseHas('project_members', ['role' => 'lead']);
    }

    public function test_viewer_cannot_change_membership(): void
    {
        $u = $this->as('viewer');
        $p = Project::create(['key' => 'ERP', 'name' => 'ERP']);
        $e = $this->emp('BE-001');
        $this->putJson("/api/v1/projects/{$p->id}/members/{$e->id}", [])->assertStatus(403);
        $this->assertDatabaseHas('audit_logs', ['actor_id' => $u->id, 'outcome' => 'denied']);
        $this->assertDatabaseCount('project_members', 0);
    }
}
