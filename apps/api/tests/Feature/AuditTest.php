<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class AuditTest extends TestCase
{
    use RefreshDatabase;

    public function test_viewer_write_returns_403_and_records_denied_audit(): void
    {
        $u = User::factory()->create(['role' => 'viewer']);
        $this->actingAs($u, 'sanctum')->postJson('/api/v1/_probe/write')
            ->assertStatus(403)->assertJsonPath('error.code', 'forbidden');
        $this->assertDatabaseHas('audit_logs', ['actor_id' => $u->id, 'outcome' => 'denied', 'action' => 'authorize.denied']);
    }

    public function test_manager_write_is_allowed(): void
    {
        $u = User::factory()->create(['role' => 'manager']);
        $this->actingAs($u, 'sanctum')->postJson('/api/v1/_probe/write')->assertOk();
    }

    public function test_login_failure_is_audited(): void
    {
        $u = User::factory()->create(['password' => 'correct-horse-battery']);
        $this->postJson('/api/v1/auth/login', ['email' => $u->email, 'password' => 'bad'])->assertStatus(401);
        $this->assertDatabaseHas('audit_logs', ['action' => 'auth.login', 'outcome' => 'denied']);
    }

    public function test_login_success_and_logout_are_audited(): void
    {
        $u = User::factory()->create(['password' => 'correct-horse-battery']);
        $token = $this->postJson('/api/v1/auth/login', ['email' => $u->email, 'password' => 'correct-horse-battery'])->json('token');
        $this->withToken($token)->postJson('/api/v1/auth/logout')->assertNoContent();
        $this->assertDatabaseHas('audit_logs', ['action' => 'auth.login', 'outcome' => 'allowed', 'actor_id' => $u->id]);
        $this->assertDatabaseHas('audit_logs', ['action' => 'auth.logout', 'actor_id' => $u->id]);
    }

    public function test_audit_rows_cannot_be_updated_or_deleted(): void
    {
        $u = User::factory()->create(['role' => 'viewer']);
        $this->actingAs($u, 'sanctum')->postJson('/api/v1/_probe/write');
        $this->expectException(\Illuminate\Database\QueryException::class);
        DB::table('audit_logs')->update(['action' => 'tampered']);
    }

    public function test_audit_rows_cannot_be_deleted(): void
    {
        $u = User::factory()->create(['role' => 'viewer']);
        $this->actingAs($u, 'sanctum')->postJson('/api/v1/_probe/write');
        $this->expectException(\Illuminate\Database\QueryException::class);
        DB::table('audit_logs')->delete();
    }

    public function test_only_ceo_and_admin_can_list_audit(): void
    {
        foreach (['viewer', 'manager'] as $role) {
            $this->actingAs(User::factory()->create(['role' => $role]), 'sanctum')->getJson('/api/v1/audit-logs')->assertStatus(403);
        }
        foreach (['ceo', 'admin'] as $role) {
            $this->actingAs(User::factory()->create(['role' => $role]), 'sanctum')->getJson('/api/v1/audit-logs')
                ->assertOk()->assertJsonStructure(['data']);
        }
    }
}
