<?php

namespace Tests\Feature;

use App\Models\Department;
use App\Models\Employee;
use App\Models\Project;
use App\Models\ProjectMember;
use App\Models\ProjectRepository;
use App\Models\Task;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Redis;
use Tests\TestCase;

class TaskSessionSyncTest extends TestCase
{
    use RefreshDatabase;

    private string $stream;

    protected function setUp(): void
    {
        parent::setUp();
        $this->stream = 'aico:events:test:'.bin2hex(random_bytes(4));
        config(['office.stream' => $this->stream, 'agents.internal_key' => 'test-key']);
    }

    protected function tearDown(): void
    {
        Redis::connection()->client()->executeRaw(['DEL', $this->stream]);
        parent::tearDown();
    }

    private function h(): array
    {
        return ['X-Internal-Key' => 'test-key'];
    }

    /** @return array{0: string, 1: string, 2: ProjectRepository} task id, session id */
    private function started(string $key = 'k1', string $path = 'E:/w/1'): array
    {
        $p = Project::firstOrCreate(['key' => 'ERP'], ['name' => 'ERP']);
        $r = ProjectRepository::firstOrCreate(['project_id' => $p->id, 'full_name' => 'acme/erp'], ['provider' => 'github', 'protected_branches' => ['main'], 'local_path' => 'E:/repos/erp']);
        $d = Department::firstOrCreate(['key' => 'engineering'], ['name' => 'Engineering']);
        $e = Employee::firstOrCreate(['employee_id' => 'BE-001'], ['name' => 'x', 'role' => 'Dev', 'department_id' => $d->id, 'status' => 'active']);
        ProjectMember::firstOrCreate(['project_id' => $p->id, 'employee_id' => $e->id]);
        $this->actingAs(User::factory()->create(['role' => 'ceo']), 'sanctum');
        $task = $this->postJson("/api/v1/projects/{$p->id}/tasks", ['title' => 'T', 'task_class' => 'coding'])->json('data.id');
        $this->postJson("/api/v1/tasks/$task/assign", ['employee_id' => 'BE-001'])->assertOk();
        $sid = $this->postJson('/api/v1/internal/sessions', [
            'employee_id' => 'BE-001', 'repository_id' => $r->id, 'task_ref' => 'T', 'idempotency_key' => $key, 'worktree_path' => $path, 'branch' => 'feature/x', 'task_id' => $task,
        ], $this->h())->assertCreated()->json('data.id');

        return [$task, $sid, $r];
    }

    private function go(string $sid, string $to, array $extra = [])
    {
        return $this->postJson("/api/v1/internal/sessions/$sid/transition", ['to' => $to] + $extra, $this->h());
    }

    private function taskStatus(string $task): string
    {
        return Task::find($task)->status;
    }

    public function test_session_running_blocked_completed_drive_task_running_blocked_in_review(): void
    {
        [$task, $sid] = $this->started();
        $this->assertSame('assigned', $this->taskStatus($task), 'a starting session does not yet mean running');
        $this->go($sid, 'running')->assertOk();
        $this->assertSame('running', $this->taskStatus($task));
        $this->go($sid, 'blocked', ['reason' => 'need key'])->assertOk();
        $this->assertSame('blocked', $this->taskStatus($task));
        $this->go($sid, 'running')->assertOk();
        $this->assertSame('running', $this->taskStatus($task));
        $this->go($sid, 'waiting', ['reason' => 'rate_limited'])->assertOk();
        $this->assertSame('running', $this->taskStatus($task), 'waiting is not a task state');
        $this->go($sid, 'running')->assertOk();
        $this->go($sid, 'completed')->assertOk();
        $this->assertSame('in_review', $this->taskStatus($task), 'implementation finished is never "done"');
        $types = \DB::table('task_events')->where('task_id', $task)->where('actor_type', 'agent')->orderBy('id')->pluck('to_status')->all();
        $this->assertSame(['running', 'blocked', 'running', 'in_review'], $types);
        $this->assertSame('BE-001', \DB::table('task_events')->where('task_id', $task)->where('actor_type', 'agent')->value('actor_id'));
    }

    public function test_completing_while_blocked_still_ends_in_review(): void
    {
        [$task, $sid] = $this->started();
        $this->go($sid, 'running')->assertOk();
        $this->go($sid, 'blocked', ['reason' => 'x'])->assertOk();
        $this->go($sid, 'completed')->assertOk();
        $this->assertSame('in_review', $this->taskStatus($task));
    }

    public function test_session_failed_returns_task_to_assigned_with_last_failure(): void
    {
        [$task, $sid] = $this->started();
        $this->go($sid, 'running')->assertOk();
        $this->go($sid, 'failed', ['reason' => 'auth'])->assertOk();
        $t = Task::find($task);
        $this->assertSame('assigned', $t->status);
        $this->assertSame('auth', $t->last_failure);
        $this->assertNotNull($t->assignee_employee_id, 'the assignment stays so a person can re-dispatch or reassign');
    }

    public function test_failure_before_running_keeps_task_assigned_and_records_the_reason(): void
    {
        [$task, $sid] = $this->started();
        $this->go($sid, 'failed', ['reason' => 'worktree'])->assertOk();
        $t = Task::find($task);
        $this->assertSame('assigned', $t->status);
        $this->assertSame('worktree', $t->last_failure);
    }

    public function test_interrupted_sessions_leave_the_task_running(): void
    {
        [$task, $sid] = $this->started();
        $this->go($sid, 'running')->assertOk();
        $this->go($sid, 'interrupted', ['reason' => 'lease_expired'])->assertOk();
        $this->assertSame('running', $this->taskStatus($task));
        $this->go($sid, 'running')->assertOk();
        $this->assertSame('running', $this->taskStatus($task));
    }

    public function test_unlinked_sessions_do_not_touch_tasks_and_a_cancelled_task_never_blocks_a_session(): void
    {
        [$task, $sid, $r] = $this->started();
        $this->postJson("/api/v1/tasks/$task/cancel")->assertOk();
        $this->go($sid, 'running')->assertOk(); // the session transition must succeed even though the task cannot follow
        $this->go($sid, 'completed')->assertOk();
        $this->assertSame('cancelled', $this->taskStatus($task));

        $other = $this->postJson('/api/v1/internal/sessions', [
            'employee_id' => 'BE-001', 'repository_id' => $r->id, 'task_ref' => 'free', 'idempotency_key' => 'k-free', 'worktree_path' => 'E:/w/free', 'branch' => 'feature/y',
        ], $this->h())->assertCreated()->json('data.id');
        $this->go($other, 'running')->assertOk();
        $this->assertSame('cancelled', $this->taskStatus($task));
    }
}
