<?php

namespace Tests\Feature;

use App\Models\Project;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class ProjectDependencyTest extends TestCase
{
    use RefreshDatabase;

    private function as(string $role): User
    {
        $u = User::factory()->create(['role' => $role]);
        $this->actingAs($u, 'sanctum');
        return $u;
    }

    private function projects(int $n): array
    {
        return array_map(fn ($i) => Project::create(['key' => 'P'.$i, 'name' => 'Project '.$i]), range(1, $n));
    }

    public function test_adds_dependency(): void
    {
        $this->as('ceo');
        [$a, $b] = $this->projects(2);
        $this->postJson("/api/v1/projects/{$a->id}/dependencies", ['depends_on_project_id' => $b->id, 'note' => 'shared auth'])->assertCreated();
        $this->assertDatabaseHas('project_dependencies', ['project_id' => $a->id, 'depends_on_project_id' => $b->id]);
    }

    public function test_self_dependency_422(): void
    {
        $this->as('ceo');
        [$a] = $this->projects(1);
        $this->postJson("/api/v1/projects/{$a->id}/dependencies", ['depends_on_project_id' => $a->id])->assertStatus(422);
    }

    public function test_three_project_cycle_422(): void
    {
        $this->as('ceo');
        [$a, $b, $c] = $this->projects(3);
        $this->postJson("/api/v1/projects/{$a->id}/dependencies", ['depends_on_project_id' => $b->id])->assertCreated();
        $this->postJson("/api/v1/projects/{$b->id}/dependencies", ['depends_on_project_id' => $c->id])->assertCreated();
        $this->postJson("/api/v1/projects/{$c->id}/dependencies", ['depends_on_project_id' => $a->id])->assertStatus(422);
        $this->assertDatabaseCount('project_dependencies', 2);
    }

    public function test_lists_upstream_and_downstream(): void
    {
        $this->as('ceo');
        [$a, $b, $c] = $this->projects(3);
        $this->postJson("/api/v1/projects/{$a->id}/dependencies", ['depends_on_project_id' => $b->id]);
        $this->postJson("/api/v1/projects/{$b->id}/dependencies", ['depends_on_project_id' => $c->id]);
        $r = $this->getJson("/api/v1/projects/{$b->id}/dependencies")->assertOk();
        $this->assertSame(['P3'], collect($r->json('upstream'))->pluck('key')->all());
        $this->assertSame(['P1'], collect($r->json('downstream'))->pluck('key')->all());
    }

    public function test_duplicate_dependency_is_idempotent(): void
    {
        $this->as('ceo');
        [$a, $b] = $this->projects(2);
        $this->postJson("/api/v1/projects/{$a->id}/dependencies", ['depends_on_project_id' => $b->id])->assertCreated();
        $this->postJson("/api/v1/projects/{$a->id}/dependencies", ['depends_on_project_id' => $b->id])->assertOk();
        $this->assertDatabaseCount('project_dependencies', 1);
    }

    public function test_delete_removes_dependency_and_unknown_project_422(): void
    {
        $this->as('ceo');
        [$a, $b] = $this->projects(2);
        $this->postJson("/api/v1/projects/{$a->id}/dependencies", ['depends_on_project_id' => $b->id]);
        $this->deleteJson("/api/v1/projects/{$a->id}/dependencies/{$b->id}")->assertNoContent();
        $this->assertDatabaseCount('project_dependencies', 0);
        $this->postJson("/api/v1/projects/{$a->id}/dependencies", ['depends_on_project_id' => '00000000-0000-0000-0000-000000000000'])->assertStatus(422);
    }

    public function test_viewer_cannot_add_dependency(): void
    {
        $this->as('viewer');
        [$a, $b] = $this->projects(2);
        $this->postJson("/api/v1/projects/{$a->id}/dependencies", ['depends_on_project_id' => $b->id])->assertStatus(403);
    }

    public function test_projects_index_includes_depends_on_keys(): void
    {
        $this->as('ceo');
        [$a, $b, $c] = $this->projects(3);
        $this->postJson("/api/v1/projects/{$a->id}/dependencies", ['depends_on_project_id' => $b->id]);
        $this->postJson("/api/v1/projects/{$a->id}/dependencies", ['depends_on_project_id' => $c->id]);
        $rows = collect($this->getJson('/api/v1/projects')->assertOk()->json('data'))->keyBy('key');
        $this->assertEqualsCanonicalizing(['P2', 'P3'], $rows['P1']['depends_on']);
        $this->assertSame([], $rows['P2']['depends_on']);
    }
}
