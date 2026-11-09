<?php

namespace Tests\Feature;

use App\Models\Project;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class ProjectTest extends TestCase
{
    use RefreshDatabase;

    private function as(string $role): User
    {
        $u = User::factory()->create(['role' => $role]);
        $this->actingAs($u, 'sanctum');
        return $u;
    }

    public function test_ceo_creates_project(): void
    {
        $this->as('ceo');
        $this->postJson('/api/v1/projects', ['key' => 'ERP', 'name' => 'SaaS ERP', 'priority' => 2, 'deadline' => '2027-03-01'])
            ->assertCreated()->assertJsonPath('data.key', 'ERP')->assertJsonPath('data.status', 'active');
    }

    public function test_duplicate_key_422(): void
    {
        $this->as('ceo');
        Project::create(['key' => 'ERP', 'name' => 'A']);
        $this->postJson('/api/v1/projects', ['key' => 'ERP', 'name' => 'B'])->assertStatus(422);
    }

    public function test_invalid_key_and_priority_rejected(): void
    {
        $this->as('ceo');
        $this->postJson('/api/v1/projects', ['key' => 'bad key!', 'name' => 'x'])->assertStatus(422);
        $this->postJson('/api/v1/projects', ['key' => 'OK', 'name' => 'x', 'priority' => 9])->assertStatus(422);
    }

    public function test_viewer_cannot_create_403_audited(): void
    {
        $u = $this->as('viewer');
        $this->postJson('/api/v1/projects', ['key' => 'HRM', 'name' => 'HRM'])->assertStatus(403);
        $this->assertDatabaseHas('audit_logs', ['actor_id' => $u->id, 'outcome' => 'denied']);
        $this->assertDatabaseMissing('projects', ['key' => 'HRM']);
    }

    public function test_repository_requires_owner_slash_name_422(): void
    {
        $this->as('ceo');
        $p = Project::create(['key' => 'ERP', 'name' => 'ERP']);
        $this->postJson("/api/v1/projects/{$p->id}/repositories", ['provider' => 'github', 'full_name' => 'not-a-repo'])->assertStatus(422);
        $this->postJson("/api/v1/projects/{$p->id}/repositories", ['provider' => 'github', 'full_name' => 'acme/erp'])->assertCreated();
    }

    public function test_protected_branches_default_to_main(): void
    {
        $this->as('ceo');
        $p = Project::create(['key' => 'ERP', 'name' => 'ERP']);
        $this->postJson("/api/v1/projects/{$p->id}/repositories", ['provider' => 'github', 'full_name' => 'acme/erp'])
            ->assertCreated()->assertJsonPath('data.protected_branches', ['main'])->assertJsonPath('data.default_branch', 'main');
    }

    public function test_production_environment_forces_requires_approval(): void
    {
        $this->as('ceo');
        $p = Project::create(['key' => 'ERP', 'name' => 'ERP']);
        $this->postJson("/api/v1/projects/{$p->id}/environments", ['name' => 'prod', 'kind' => 'production', 'requires_approval' => false])
            ->assertCreated()->assertJsonPath('data.requires_approval', true);
        $this->postJson("/api/v1/projects/{$p->id}/environments", ['name' => 'dev', 'kind' => 'dev', 'requires_approval' => false])
            ->assertCreated()->assertJsonPath('data.requires_approval', false);
    }

    public function test_project_detail_includes_repositories_and_environments(): void
    {
        $this->as('ceo');
        $p = Project::create(['key' => 'ERP', 'name' => 'ERP']);
        $this->postJson("/api/v1/projects/{$p->id}/repositories", ['provider' => 'github', 'full_name' => 'acme/erp']);
        $this->postJson("/api/v1/projects/{$p->id}/environments", ['name' => 'staging', 'kind' => 'staging']);
        $this->getJson("/api/v1/projects/{$p->id}")->assertOk()
            ->assertJsonCount(1, 'data.repositories')->assertJsonCount(1, 'data.environments');
    }

    public function test_secret_ref_is_accepted_but_secret_like_values_are_rejected(): void
    {
        $this->as('ceo');
        $p = Project::create(['key' => 'ERP', 'name' => 'ERP']);
        $this->postJson("/api/v1/projects/{$p->id}/repositories", ['provider' => 'github', 'full_name' => 'acme/erp', 'secret_ref' => 'cred:erp-github'])->assertCreated();
        $this->postJson("/api/v1/projects/{$p->id}/repositories", ['provider' => 'github', 'full_name' => 'acme/erp2', 'secret_ref' => 'ghp_abcdefghijklmnopqrstuvwxyz0123456789'])->assertStatus(422);
    }

    public function test_listing_requires_auth_and_is_empty_when_no_projects(): void
    {
        $this->getJson('/api/v1/projects')->assertStatus(401);
        $this->as('viewer');
        $this->getJson('/api/v1/projects')->assertOk()->assertJsonPath('data', []);
    }
}
