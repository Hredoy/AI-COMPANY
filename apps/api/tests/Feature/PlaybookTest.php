<?php

namespace Tests\Feature;

use App\Models\Project;
use App\Models\Task;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class PlaybookTest extends TestCase
{
    use RefreshDatabase;

    private function as(string $role): User
    {
        $u = User::factory()->create(['role' => $role]);
        $this->actingAs($u, 'sanctum');

        return $u;
    }

    private function body(array $over = []): array
    {
        return array_merge(['name' => 'Ship a feature', 'description' => 'Standard path', 'steps' => [
            ['title' => 'Write the code', 'description' => 'Small and tested', 'task_class' => 'coding', 'priority' => 2],
            ['title' => 'Test it', 'task_class' => 'qa'],
        ]], $over);
    }

    public function test_requires_login_and_only_managers_and_above_can_write(): void
    {
        $this->getJson('/api/v1/playbooks')->assertStatus(401);
        $this->as('viewer');
        $this->getJson('/api/v1/playbooks')->assertOk();
        $this->postJson('/api/v1/playbooks', $this->body())->assertStatus(403);
        $this->as('manager');
        $this->postJson('/api/v1/playbooks', $this->body())->assertStatus(201)->assertJsonPath('data.steps.1.task_class', 'qa');
    }

    public function test_validation_names_are_unique_and_steps_are_bounded(): void
    {
        $this->as('ceo');
        $this->postJson('/api/v1/playbooks', $this->body())->assertStatus(201);
        $this->postJson('/api/v1/playbooks', $this->body(['name' => 'SHIP A FEATURE']))->assertStatus(422);
        $this->postJson('/api/v1/playbooks', $this->body(['name' => 'Empty', 'steps' => []]))->assertStatus(422);
        $this->postJson('/api/v1/playbooks', $this->body(['name' => 'Many', 'steps' => array_fill(0, 21, ['title' => 'x'])]))->assertStatus(422);
        $this->postJson('/api/v1/playbooks', $this->body(['name' => 'Bad', 'steps' => [['title' => 'x', 'task_class' => 'deploy']]]))->assertStatus(422);
        $this->postJson('/api/v1/playbooks', $this->body(['name' => 'Blank', 'steps' => [['title' => '  ']]]))->assertStatus(422);
        $this->assertSame(1, DB::table('playbooks')->count());
    }

    public function test_instantiate_creates_one_created_task_per_step_in_order_and_audits(): void
    {
        $u = $this->as('manager');
        $pb = $this->postJson('/api/v1/playbooks', $this->body())->json('data');
        $p = Project::create(['key' => 'ERP', 'name' => 'ERP']);

        $r = $this->postJson("/api/v1/playbooks/{$pb['id']}/instantiate", ['project_id' => $p->id])->assertStatus(201);

        $this->assertSame(['Write the code', 'Test it'], array_column($r->json('data'), 'title'));
        $tasks = Task::where('project_id', $p->id)->orderBy('created_at')->orderBy('title', 'desc')->get();
        $this->assertCount(2, $tasks);
        $this->assertSame(['created'], $tasks->pluck('status')->unique()->values()->all());
        $this->assertSame('qa', Task::where('title', 'Test it')->value('task_class'));
        $this->assertSame(2, (int) Task::where('title', 'Write the code')->value('priority'));
        $this->assertStringContainsString('Ship a feature', (string) Task::where('title', 'Test it')->value('description'));
        $this->assertStringContainsString('step 2 of 2', (string) Task::where('title', 'Test it')->value('description'));
        $this->assertSame(1, DB::table('audit_logs')->where('action', 'playbook.instantiate')->where('actor_id', $u->id)->count());
    }

    public function test_instantiate_refuses_an_unknown_project_and_is_all_or_nothing(): void
    {
        $this->as('manager');
        $pb = $this->postJson('/api/v1/playbooks', $this->body())->json('data');
        $this->postJson("/api/v1/playbooks/{$pb['id']}/instantiate", ['project_id' => '00000000-0000-0000-0000-000000000000'])->assertStatus(422);
        $this->postJson("/api/v1/playbooks/{$pb['id']}/instantiate", [])->assertStatus(422);
        $this->postJson('/api/v1/playbooks/00000000-0000-0000-0000-000000000000/instantiate', ['project_id' => Project::create(['key' => 'X', 'name' => 'X'])->id])->assertStatus(404);
        $this->assertSame(0, Task::count());
    }

    public function test_delete_removes_the_playbook_but_not_tasks_made_from_it(): void
    {
        $this->as('ceo');
        $pb = $this->postJson('/api/v1/playbooks', $this->body())->json('data');
        $p = Project::create(['key' => 'ERP', 'name' => 'ERP']);
        $this->postJson("/api/v1/playbooks/{$pb['id']}/instantiate", ['project_id' => $p->id])->assertStatus(201);

        $this->as('viewer');
        $this->deleteJson("/api/v1/playbooks/{$pb['id']}")->assertStatus(403);
        $this->as('ceo');
        $this->deleteJson("/api/v1/playbooks/{$pb['id']}")->assertOk();
        $this->getJson("/api/v1/playbooks/{$pb['id']}")->assertStatus(404);
        $this->assertSame(2, Task::count());
        $this->assertSame(1, DB::table('audit_logs')->where('action', 'playbook.delete')->count());
    }
}
