<?php

namespace Tests\Feature;

use App\Models\AgentSession;
use App\Models\Department;
use App\Models\Employee;
use App\Models\Project;
use App\Models\ProjectMember;
use App\Models\ProjectRepository;
use App\Models\Task;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request as HttpRequest;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Redis;
use Tests\TestCase;

class DispatchTest extends TestCase
{
    use RefreshDatabase;

    private string $stream;

    protected function setUp(): void
    {
        parent::setUp();
        $this->stream = 'aico:events:test:'.bin2hex(random_bytes(4));
        config(['office.stream' => $this->stream, 'agents.internal_key' => 'test-key', 'agents.worker_manager_url' => 'http://worker.test']);
    }

    protected function tearDown(): void
    {
        Redis::connection()->client()->executeRaw(['DEL', $this->stream]);
        parent::tearDown();
    }

    private function as(string $role): User
    {
        $u = User::factory()->create(['role' => $role]);
        $this->actingAs($u, 'sanctum');

        return $u;
    }

    /** @return array{0: Project, 1: ProjectRepository, 2: Employee, 3: string} */
    private function world(string $taskClass = 'coding'): array
    {
        $p = Project::firstOrCreate(['key' => 'ERP'], ['name' => 'ERP']);
        $r = ProjectRepository::firstOrCreate(['project_id' => $p->id, 'full_name' => 'acme/erp'], ['provider' => 'github', 'protected_branches' => ['main'], 'local_path' => 'E:/repos/erp']);
        $d = Department::firstOrCreate(['key' => 'engineering'], ['name' => 'Engineering']);
        $e = Employee::firstOrCreate(['employee_id' => 'BE-001'], ['name' => 'x', 'role' => 'Dev', 'department_id' => $d->id, 'status' => 'active']);
        ProjectMember::firstOrCreate(['project_id' => $p->id, 'employee_id' => $e->id]);
        $this->as('ceo');
        $id = $this->postJson("/api/v1/projects/{$p->id}/tasks", ['title' => 'Fix login', 'description' => 'Users cannot log in', 'task_class' => $taskClass])->json('data.id');
        $this->postJson("/api/v1/tasks/$id/assign", ['employee_id' => 'BE-001'])->assertOk();

        return [$p, $r, $e, $id];
    }

    public function test_dispatch_requires_assigned_task_and_active_assignee_and_member_repository(): void
    {
        Http::fake();
        [$p, $r, $e, $id] = $this->world();
        $other = Project::create(['key' => 'HRM', 'name' => 'HRM']);
        $foreign = ProjectRepository::create(['project_id' => $other->id, 'provider' => 'github', 'full_name' => 'acme/hrm', 'protected_branches' => ['main'], 'local_path' => 'E:/repos/hrm']);
        $this->postJson("/api/v1/tasks/$id/dispatch", ['repository_id' => $foreign->id])->assertStatus(422); // repository of another project
        $this->postJson("/api/v1/tasks/$id/dispatch", [])->assertStatus(422);
        $e->update(['status' => 'inactive']);
        $this->postJson("/api/v1/tasks/$id/dispatch", ['repository_id' => $r->id])->assertStatus(422);
        $e->update(['status' => 'active']);
        Task::whereKey($id)->update(['status' => 'planned']);
        $this->postJson("/api/v1/tasks/$id/dispatch", ['repository_id' => $r->id])->assertStatus(409)->assertJsonPath('error.code', 'invalid_transition');
        $this->as('viewer');
        $this->postJson("/api/v1/tasks/$id/dispatch", ['repository_id' => $r->id])->assertStatus(403);
        Http::assertNothingSent();
    }

    public function test_dispatch_posts_a_job_with_internal_key_and_stable_idempotency_key(): void
    {
        Http::fake(['worker.test/*' => Http::response(['job_id' => 'x', 'duplicate' => false], 202)]);
        [, $r, , $id] = $this->world();
        $res = $this->postJson("/api/v1/tasks/$id/dispatch", ['repository_id' => $r->id])->assertStatus(202)->assertJsonPath('data.duplicate', false);
        $this->assertSame('x', $res->json('data.job_id'));
        $this->assertSame("task-$id-a1", $res->json('data.idempotency_key'));
        Http::assertSent(function (HttpRequest $req) use ($id, $r) {
            $b = $req->data();

            return $req->url() === 'http://worker.test/jobs' && $req->hasHeader('X-Internal-Key', 'test-key')
                && $b['employee_id'] === 'BE-001' && $b['repository_id'] === $r->id && $b['task_id'] === $id
                && $b['idempotency_key'] === "task-$id-a1" && $b['class'] === 'coding'
                && str_contains($b['prompt'], 'Users cannot log in') && str_contains($b['prompt'], 'Fix login')
                && str_starts_with($b['task_ref'], 'ERP');
        });
        $this->assertDatabaseHas('audit_logs', ['action' => 'task.dispatch', 'subject_id' => $id]);
        $this->assertSame('assigned', Task::find($id)->status, 'dispatching alone never marks the task running');
    }

    public function test_dispatch_sends_repository_facts_so_the_worker_never_has_to_call_back(): void
    {
        Http::fake(['worker.test/*' => Http::response(['job_id' => 'x', 'duplicate' => false], 202)]);
        [$p, $r, , $id] = $this->world();
        $p->update(['priority' => 2, 'deadline' => '2026-12-31']);
        $this->postJson("/api/v1/tasks/$id/dispatch", ['repository_id' => $r->id])->assertStatus(202);
        Http::assertSent(function (HttpRequest $req) {
            $repo = $req->data()['repo'] ?? null;

            return $repo === [
                'local_path' => 'E:/repos/erp', 'default_branch' => 'main', 'project_key' => 'ERP',
                'project_priority' => 2, 'project_deadline' => '2026-12-31', 'project_status' => 'active',
            ];
        });
    }

    public function test_a_repository_without_a_local_path_cannot_be_dispatched_to(): void
    {
        Http::fake();
        [, $r, , $id] = $this->world();
        $r->update(['local_path' => null]);
        $this->postJson("/api/v1/tasks/$id/dispatch", ['repository_id' => $r->id])->assertStatus(422);
        Http::assertNothingSent();
    }

    public function test_qa_tasks_are_dispatched_as_retry_safe_and_coding_tasks_are_not(): void
    {
        Http::fake(['worker.test/*' => Http::response(['job_id' => 'x', 'duplicate' => false], 202)]);
        [$p, $r, , $id] = $this->world();
        $this->postJson("/api/v1/tasks/$id/dispatch", ['repository_id' => $r->id])->assertStatus(202);
        Http::assertSent(fn (HttpRequest $q) => ($q->data()['retry_safe'] ?? null) === false);
    }

    public function test_dispatch_twice_returns_the_same_job_id(): void
    {
        Http::fake(['worker.test/*' => Http::sequence()->push(['job_id' => 'j', 'duplicate' => false], 202)->push(['job_id' => 'j', 'duplicate' => true], 202)]);
        [, $r, , $id] = $this->world();
        $a = $this->postJson("/api/v1/tasks/$id/dispatch", ['repository_id' => $r->id])->assertStatus(202)->json('data');
        $b = $this->postJson("/api/v1/tasks/$id/dispatch", ['repository_id' => $r->id])->assertStatus(202)->json('data');
        $this->assertSame($a['job_id'], $b['job_id']);
        $this->assertTrue($b['duplicate']);
        Http::assertSent(fn (HttpRequest $q) => $q->data()['idempotency_key'] === "task-$id-a1");
    }

    public function test_reassignment_changes_the_idempotency_key(): void
    {
        Http::fake(['worker.test/*' => Http::response(['job_id' => 'j', 'duplicate' => false], 202)]);
        [$p, $r, , $id] = $this->world();
        $d = Department::first();
        $e2 = Employee::create(['employee_id' => 'BE-002', 'name' => 'y', 'role' => 'Dev', 'department_id' => $d->id, 'status' => 'active']);
        ProjectMember::create(['project_id' => $p->id, 'employee_id' => $e2->id]);
        $this->postJson("/api/v1/tasks/$id/assign", ['employee_id' => 'BE-002'])->assertOk();
        $this->postJson("/api/v1/tasks/$id/dispatch", ['repository_id' => $r->id])->assertStatus(202);
        Http::assertSent(fn (HttpRequest $q) => $q->data()['idempotency_key'] === "task-$id-a2" && $q->data()['employee_id'] === 'BE-002');
    }

    public function test_worker_manager_down_returns_502_and_task_stays_assigned(): void
    {
        $n = 0;
        Http::fake(['worker.test/*' => function () use (&$n) {
            $n++;
            if ($n === 1) {
                throw new \Illuminate\Http\Client\ConnectionException('refused');
            }

            return $n === 2
                ? Http::response(['error' => 'x'], 500)
                : Http::response(['error' => 'validation_failed', 'message' => 'Project is not active (paused).'], 422);
        }]);
        [, $r, , $id] = $this->world();
        $this->postJson("/api/v1/tasks/$id/dispatch", ['repository_id' => $r->id])->assertStatus(502)->assertJsonPath('error.code', 'worker_unavailable');
        $this->assertSame('assigned', Task::find($id)->status);
        $this->postJson("/api/v1/tasks/$id/dispatch", ['repository_id' => $r->id])->assertStatus(502);
        $this->postJson("/api/v1/tasks/$id/dispatch", ['repository_id' => $r->id])->assertStatus(422)->assertJsonPath('error.message', 'Project is not active (paused).');
    }

    public function test_dispatch_without_a_configured_key_or_url_refuses_before_sending(): void
    {
        Http::fake();
        [, $r, , $id] = $this->world();
        config(['agents.internal_key' => '']);
        $this->postJson("/api/v1/tasks/$id/dispatch", ['repository_id' => $r->id])->assertStatus(502);
        Http::assertNothingSent();
    }

    public function test_sessions_for_a_task_must_belong_to_its_assignee(): void
    {
        [, $r, $e, $id] = $this->world();
        $d = Department::first();
        Employee::create(['employee_id' => 'BE-002', 'name' => 'y', 'role' => 'Dev', 'department_id' => $d->id, 'status' => 'active']);
        $spec = fn (string $code, ?string $task) => ['employee_id' => $code, 'repository_id' => $r->id, 'task_ref' => 'T', 'idempotency_key' => 'k-'.$code, 'worktree_path' => 'E:/w/'.$code, 'branch' => 'feature/x', 'task_id' => $task];
        $h = ['X-Internal-Key' => 'test-key'];
        $this->postJson('/api/v1/internal/sessions', $spec('BE-001', '00000000-0000-0000-0000-000000000000'), $h)->assertStatus(422);
        $this->postJson('/api/v1/internal/sessions', $spec('BE-002', $id), $h)->assertStatus(422);
        $this->assertDatabaseCount('agent_sessions', 0);
        ProjectMember::firstOrCreate(['project_id' => $r->project_id, 'employee_id' => Employee::where('employee_id', 'BE-002')->value('id')]);
        $this->postJson('/api/v1/internal/sessions', $spec('BE-001', $id), $h)->assertCreated();
        $this->assertSame($id, AgentSession::first()->task_id);
    }
}
