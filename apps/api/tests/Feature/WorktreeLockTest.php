<?php

namespace Tests\Feature;

use App\Models\Department;
use App\Models\Employee;
use App\Models\Project;
use App\Models\ProjectMember;
use App\Models\ProjectRepository;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class WorktreeLockTest extends TestCase
{
    use RefreshDatabase;

    private function as(string $role): User
    {
        $u = User::factory()->create(['role' => $role]);
        $this->actingAs($u, 'sanctum');
        return $u;
    }

    private function setupRepo(string $key = 'ERP', string $full = 'acme/erp'): array
    {
        $p = Project::create(['key' => $key, 'name' => $key]);
        $r = ProjectRepository::create(['project_id' => $p->id, 'provider' => 'github', 'full_name' => $full, 'protected_branches' => ['main']]);
        return [$p, $r];
    }

    private function member(Project $p, string $id): Employee
    {
        $d = Department::firstOrCreate(['key' => 'eng'], ['name' => 'Engineering']);
        $e = Employee::create(['employee_id' => $id, 'name' => $id, 'role' => 'Dev', 'department_id' => $d->id, 'status' => 'active']);
        ProjectMember::create(['project_id' => $p->id, 'employee_id' => $e->id]);
        return $e;
    }

    private function acquire(ProjectRepository $r, Employee $e, string $path)
    {
        return $this->postJson("/api/v1/repositories/{$r->id}/worktrees", ['path' => $path, 'employee_id' => $e->id]);
    }

    public function test_second_acquire_same_path_409(): void
    {
        $this->as('ceo');
        [$p, $r] = $this->setupRepo();
        $a = $this->member($p, 'BE-001');
        $b = $this->member($p, 'BE-002');
        $this->acquire($r, $a, 'E:/work/erp/wt1')->assertCreated();
        $this->acquire($r, $b, 'E:/work/erp/wt1')->assertStatus(409)->assertJsonPath('error.code', 'worktree_busy');
    }

    public function test_release_then_reacquire_ok(): void
    {
        $this->as('ceo');
        [$p, $r] = $this->setupRepo();
        $a = $this->member($p, 'BE-001');
        $id = $this->acquire($r, $a, 'E:/work/erp/wt1')->assertCreated()->json('data.id');
        $this->deleteJson("/api/v1/worktrees/$id")->assertNoContent();
        $this->deleteJson("/api/v1/worktrees/$id")->assertNoContent();
        $this->acquire($r, $a, 'E:/work/erp/wt1')->assertCreated();
    }

    public function test_different_paths_same_repo_ok(): void
    {
        $this->as('ceo');
        [$p, $r] = $this->setupRepo();
        $a = $this->member($p, 'BE-001');
        $this->acquire($r, $a, 'E:/work/erp/wt1')->assertCreated();
        $this->acquire($r, $a, 'E:/work/erp/wt2')->assertCreated();
    }

    public function test_same_path_in_different_repositories_ok(): void
    {
        $this->as('ceo');
        [$p1, $r1] = $this->setupRepo('AAA', 'acme/a');
        [$p2, $r2] = $this->setupRepo('BBB', 'acme/b');
        $a = $this->member($p1, 'BE-001');
        $b = $this->member($p2, 'BE-002');
        $this->acquire($r1, $a, 'E:/work/shared')->assertCreated();
        $this->acquire($r2, $b, 'E:/work/shared')->assertCreated();
    }

    public function test_nested_paths_conflict(): void
    {
        $this->as('ceo');
        [$p, $r] = $this->setupRepo();
        $a = $this->member($p, 'BE-001');
        $this->acquire($r, $a, 'E:/work/erp')->assertCreated();
        $this->acquire($r, $a, 'E:/work/erp/sub')->assertStatus(409);
        $this->acquire($r, $a, 'E:/work')->assertStatus(409);
        $this->acquire($r, $a, 'E:/work/erp2')->assertCreated();
    }

    public function test_path_comparison_ignores_case_and_slash_style(): void
    {
        $this->as('ceo');
        [$p, $r] = $this->setupRepo();
        $a = $this->member($p, 'BE-001');
        $this->acquire($r, $a, 'E:\\Work\\ERP\\WT1')->assertCreated();
        $this->acquire($r, $a, 'e:/work/erp/wt1/')->assertStatus(409);
    }

    public function test_non_member_cannot_acquire_403_audited(): void
    {
        $u = $this->as('ceo');
        [$p, $r] = $this->setupRepo('ERP', 'acme/erp');
        [$p2] = $this->setupRepo('HRM', 'acme/hrm');
        $outsider = $this->member($p2, 'FE-001');
        $this->acquire($r, $outsider, 'E:/work/erp/wt1')->assertStatus(403);
        $this->assertDatabaseHas('audit_logs', ['action' => 'project.access.denied', 'outcome' => 'denied', 'actor_id' => $u->id]);
        $this->assertDatabaseCount('worktree_locks', 0);
    }

    public function test_viewer_cannot_acquire_and_empty_path_is_422(): void
    {
        [$p, $r] = $this->setupRepo();
        $a = $this->member($p, 'BE-001');
        $this->as('viewer');
        $this->acquire($r, $a, 'E:/x')->assertStatus(403);
        $this->as('ceo');
        $this->acquire($r, $a, '')->assertStatus(422);
    }
}
