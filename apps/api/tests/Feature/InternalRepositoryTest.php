<?php

namespace Tests\Feature;

use App\Models\AgentSession;
use App\Models\ExecutionRecoveryEvent;
use App\Models\Department;
use App\Models\Employee;
use App\Models\Project;
use App\Models\ProjectMember;
use App\Models\ProjectRepository;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class InternalRepositoryTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        config(['agents.internal_key' => 'test-key']);
    }

    public function test_repository_lookup_requires_key_and_returns_scheduling_facts(): void
    {
        $p = Project::create(['key' => 'ERP', 'name' => 'ERP', 'priority' => 2, 'deadline' => '2026-12-01']);
        $r = ProjectRepository::create(['project_id' => $p->id, 'provider' => 'github', 'full_name' => 'acme/erp', 'protected_branches' => ['main'], 'local_path' => 'E:/repos/erp', 'default_branch' => 'main']);
        $this->getJson("/api/v1/internal/repositories/{$r->id}")->assertStatus(401);
        $this->getJson("/api/v1/internal/repositories/{$r->id}", ['X-Internal-Key' => 'test-key'])->assertOk()
            ->assertJsonPath('data.project_key', 'ERP')
            ->assertJsonPath('data.project_priority', 2)
            ->assertJsonPath('data.local_path', 'E:/repos/erp')
            ->assertJsonPath('data.default_branch', 'main')
            ->assertJsonPath('data.project_deadline', '2026-12-01');
        $this->getJson('/api/v1/internal/repositories/00000000-0000-0000-0000-000000000000', ['X-Internal-Key' => 'test-key'])->assertStatus(404);
        $this->getJson('/api/v1/internal/repositories/nope', ['X-Internal-Key' => 'test-key'])->assertStatus(404);
    }

    public function test_internal_session_list_counts_recovery_attempts_excluding_lease_expiry(): void
    {
        $p = Project::create(['key' => 'ERP', 'name' => 'ERP']);
        $r = ProjectRepository::create(['project_id' => $p->id, 'provider' => 'github', 'full_name' => 'acme/erp', 'protected_branches' => ['main']]);
        $d = Department::create(['key' => 'eng', 'name' => 'Engineering']);
        $e = Employee::create(['employee_id' => 'BE-001', 'name' => 'x', 'role' => 'Dev', 'department_id' => $d->id, 'status' => 'active']);
        ProjectMember::create(['project_id' => $p->id, 'employee_id' => $e->id]);
        $s = AgentSession::create(['employee_id' => $e->id, 'project_id' => $p->id, 'repository_id' => $r->id, 'task_ref' => 'T', 'idempotency_key' => 'k', 'worktree_path' => 'w', 'branch' => 'feature/x', 'status' => 'interrupted']);
        ExecutionRecoveryEvent::create(['session_id' => $s->id, 'action' => 'lease_expired']);
        ExecutionRecoveryEvent::create(['session_id' => $s->id, 'action' => 'resume']);
        $row = $this->getJson('/api/v1/internal/sessions?status=interrupted', ['X-Internal-Key' => 'test-key'])->assertOk()->json('data.0');
        $this->assertSame(1, $row['recovery_count']);
        $this->assertSame('BE-001', $row['employee_code']);
    }
}
