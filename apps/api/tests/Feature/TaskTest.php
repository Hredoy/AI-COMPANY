<?php

namespace Tests\Feature;

use App\Models\Project;
use App\Models\Task;
use App\Models\User;
use App\Services\TaskActor;
use App\Services\TaskStateMachine;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class TaskTest extends TestCase
{
    use RefreshDatabase;

    private function as(string $role): User
    {
        $u = User::factory()->create(['role' => $role]);
        $this->actingAs($u, 'sanctum');

        return $u;
    }

    private function project(string $key = 'ERP'): Project
    {
        return Project::firstOrCreate(['key' => $key], ['name' => $key]);
    }

    private function make(Project $p, array $over = [])
    {
        return $this->postJson("/api/v1/projects/{$p->id}/tasks", array_merge(['title' => 'Fix login', 'description' => 'Users cannot log in', 'task_class' => 'coding'], $over));
    }

    public function test_state_machine_allows_only_the_documented_transitions(): void
    {
        $ok = [
            ['created', 'planned'], ['planned', 'assigned'], ['assigned', 'running'], ['running', 'blocked'], ['blocked', 'running'],
            ['running', 'in_review'], ['in_review', 'qa'], ['qa', 'security_review'], ['security_review', 'awaiting_approval'], ['awaiting_approval', 'done'],
            ['running', 'assigned'], ['blocked', 'assigned'], ['in_review', 'running'], ['assigned', 'planned'],
        ];
        foreach ($ok as [$f, $t]) {
            $this->assertTrue(TaskStateMachine::can($f, $t), "$f -> $t");
        }
        $bad = [['created', 'running'], ['created', 'assigned'], ['planned', 'running'], ['running', 'done'], ['in_review', 'done'], ['done', 'running'], ['cancelled', 'planned'], ['assigned', 'in_review']];
        foreach ($bad as [$f, $t]) {
            $this->assertFalse(TaskStateMachine::can($f, $t), "$f -> $t");
        }
        foreach (['created', 'planned', 'assigned', 'running', 'blocked', 'in_review', 'qa'] as $s) {
            $this->assertTrue(TaskStateMachine::can($s, 'cancelled'), "$s -> cancelled");
        }
        $this->assertFalse(TaskStateMachine::can('done', 'cancelled'));
    }

    public function test_agent_actor_cannot_move_past_in_review_and_only_ceo_marks_done(): void
    {
        $agent = TaskActor::agent('BE-001');
        foreach ([['assigned', 'running'], ['running', 'blocked'], ['blocked', 'running'], ['running', 'in_review'], ['running', 'assigned'], ['blocked', 'assigned']] as [$f, $t]) {
            $this->assertTrue(TaskStateMachine::allows($f, $t, $agent), "agent $f -> $t");
        }
        foreach ([['in_review', 'qa'], ['qa', 'security_review'], ['awaiting_approval', 'done'], ['running', 'cancelled'], ['in_review', 'running']] as [$f, $t]) {
            $this->assertFalse(TaskStateMachine::allows($f, $t, $agent), "agent $f -> $t");
        }
        $staff = TaskActor::user('staff', 'u1');
        $this->assertFalse(TaskStateMachine::allows('awaiting_approval', 'done', $staff));
        $this->assertTrue(TaskStateMachine::allows('awaiting_approval', 'done', TaskActor::user('ceo', 'u2')));
        $this->assertTrue(TaskStateMachine::allows('running', 'cancelled', $staff));
    }

    public function test_create_task_requires_role_and_valid_project_and_audits(): void
    {
        $p = $this->project();
        $u = $this->as('ceo');
        $r = $this->make($p)->assertCreated()->assertJsonPath('data.status', 'created')->assertJsonPath('data.origin', 'api')->assertJsonPath('data.priority', 3);
        $this->assertDatabaseHas('audit_logs', ['action' => 'task.create', 'actor_id' => $u->id, 'subject_id' => $r->json('data.id')]);
        $this->make($p, ['title' => ''])->assertStatus(422);
        $this->make($p, ['task_class' => 'deploy'])->assertStatus(422);
        $this->make($p, ['priority' => 9])->assertStatus(422);
        $this->postJson('/api/v1/projects/00000000-0000-0000-0000-000000000000/tasks', ['title' => 'x', 'task_class' => 'coding'])->assertStatus(404);
        $this->as('manager');
        $this->make($p)->assertCreated();
        $this->as('admin');
        $this->make($p)->assertCreated();
        $this->assertDatabaseCount('tasks', 3);
    }

    public function test_viewer_can_read_but_not_write(): void
    {
        $p = $this->project();
        $this->as('ceo');
        $id = $this->make($p)->json('data.id');
        $this->as('viewer');
        $this->make($p)->assertStatus(403);
        $this->postJson("/api/v1/tasks/$id/plan", ['plan' => 'x'])->assertStatus(403);
        $this->postJson("/api/v1/tasks/$id/cancel")->assertStatus(403);
        $this->getJson("/api/v1/tasks/$id")->assertOk()->assertJsonPath('data.title', 'Fix login');
        $this->getJson('/api/v1/tasks')->assertOk();
        $this->assertDatabaseCount('tasks', 1);
    }

    public function test_unauthenticated_is_401(): void
    {
        $this->getJson('/api/v1/tasks')->assertStatus(401);
    }

    public function test_list_filters_by_project_status_assignee(): void
    {
        $a = $this->project('ERP');
        $b = $this->project('HRM');
        $this->as('ceo');
        $t1 = $this->make($a, ['title' => 'A1'])->json('data.id');
        $this->make($a, ['title' => 'A2']);
        $this->make($b, ['title' => 'B1']);
        $this->postJson("/api/v1/tasks/$t1/plan", ['plan' => 'do it'])->assertOk();
        $this->assertCount(3, $this->getJson('/api/v1/tasks')->json('data'));
        $this->assertCount(2, $this->getJson("/api/v1/tasks?project={$a->id}")->json('data'));
        $this->assertCount(1, $this->getJson('/api/v1/tasks?status=planned')->json('data'));
        $this->assertCount(1, $this->getJson('/api/v1/tasks?project=ERP&status=created')->json('data'));
        $this->assertCount(0, $this->getJson('/api/v1/tasks?assignee=BE-001')->json('data'));
        $this->getJson('/api/v1/tasks?status=bogus')->assertStatus(422);
    }

    public function test_plan_moves_created_to_planned_once(): void
    {
        $p = $this->project();
        $this->as('manager');
        $id = $this->make($p)->json('data.id');
        $this->postJson("/api/v1/tasks/$id/plan", ['plan' => ''])->assertStatus(422);
        $this->postJson("/api/v1/tasks/$id/plan", ['plan' => '1. reproduce 2. fix 3. test'])->assertOk()->assertJsonPath('data.status', 'planned')->assertJsonPath('data.plan', '1. reproduce 2. fix 3. test');
        $this->postJson("/api/v1/tasks/$id/plan", ['plan' => 'again'])->assertStatus(409)->assertJsonPath('error.code', 'invalid_transition');
        $this->assertSame('1. reproduce 2. fix 3. test', Task::find($id)->plan);
    }

    public function test_cancel_is_terminal_and_audited(): void
    {
        $p = $this->project();
        $u = $this->as('ceo');
        $id = $this->make($p)->json('data.id');
        $this->postJson("/api/v1/tasks/$id/cancel", ['reason' => 'duplicate'])->assertOk()->assertJsonPath('data.status', 'cancelled');
        $this->assertDatabaseHas('audit_logs', ['action' => 'task.cancel', 'actor_id' => $u->id, 'subject_id' => $id]);
        $this->postJson("/api/v1/tasks/$id/cancel")->assertStatus(409);
        $this->postJson("/api/v1/tasks/$id/plan", ['plan' => 'x'])->assertStatus(409);
    }

    public function test_unknown_or_malformed_task_id_is_404(): void
    {
        $this->as('ceo');
        $this->getJson('/api/v1/tasks/not-a-uuid')->assertStatus(404);
        $this->getJson('/api/v1/tasks/00000000-0000-0000-0000-000000000000')->assertStatus(404);
        $this->postJson('/api/v1/tasks/not-a-uuid/cancel')->assertStatus(404);
    }

    public function test_every_change_writes_a_task_event(): void
    {
        $p = $this->project();
        $u = $this->as('ceo');
        $id = $this->make($p)->json('data.id');
        $this->postJson("/api/v1/tasks/$id/plan", ['plan' => 'p'])->assertOk();
        $this->postJson("/api/v1/tasks/$id/cancel", ['reason' => 'nope'])->assertOk();
        $events = \DB::table('task_events')->where('task_id', $id)->orderBy('created_at')->orderBy('id')->get(['type', 'from_status', 'to_status', 'actor_type', 'actor_id']);
        $this->assertSame(['created', 'planned', 'cancelled'], $events->pluck('to_status')->all());
        $this->assertSame([null, 'created', 'planned'], $events->pluck('from_status')->all());
        $this->assertSame('ceo', $events[0]->actor_type);
        $this->assertSame($u->id, $events[0]->actor_id);
    }
}
