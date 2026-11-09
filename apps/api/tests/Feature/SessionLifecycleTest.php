<?php

namespace Tests\Feature;

use App\Models\AgentSession;
use App\Models\Department;
use App\Models\Employee;
use App\Models\Project;
use App\Models\ProjectBudget;
use App\Models\ProjectMember;
use App\Models\ProjectRepository;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Redis;
use Tests\TestCase;

class SessionLifecycleTest extends TestCase
{
    use RefreshDatabase;

    private string $stream;

    protected function setUp(): void
    {
        parent::setUp();
        $this->stream = 'aico:events:test:'.bin2hex(random_bytes(4));
        config(['office.stream' => $this->stream, 'agents.internal_key' => 'test-key', 'agents.lease_seconds' => 90]);
    }

    protected function tearDown(): void
    {
        Redis::connection()->client()->executeRaw(['DEL', $this->stream]);
        parent::tearDown();
    }

    private function events(): array
    {
        $raw = Redis::connection()->client()->executeRaw(['XRANGE', $this->stream, '-', '+']);

        return array_map(fn ($e) => json_decode($e[1][1], true), $raw ?: []);
    }

    private function h(): array
    {
        return ['X-Internal-Key' => 'test-key'];
    }

    private function running(string $code = 'BE-001', string $path = 'E:/work/erp/wt1', string $key = 'job-1'): string
    {
        $p = Project::firstOrCreate(['key' => 'ERP'], ['name' => 'ERP']);
        $r = ProjectRepository::firstOrCreate(['project_id' => $p->id, 'full_name' => 'acme/erp'], ['provider' => 'github', 'protected_branches' => ['main']]);
        $d = Department::firstOrCreate(['key' => 'eng'], ['name' => 'Engineering']);
        $e = Employee::firstOrCreate(['employee_id' => $code], ['name' => $code, 'role' => 'Dev', 'department_id' => $d->id, 'status' => 'active']);
        ProjectMember::firstOrCreate(['project_id' => $p->id, 'employee_id' => $e->id]);
        $id = $this->postJson('/api/v1/internal/sessions', [
            'employee_id' => $code, 'repository_id' => $r->id, 'task_ref' => 'ERP-1', 'idempotency_key' => $key,
            'worktree_path' => $path, 'branch' => 'feature/x',
        ], $this->h())->assertCreated()->json('data.id');
        $this->postJson("/api/v1/internal/sessions/$id/transition", ['to' => 'running'], $this->h())->assertOk();

        return $id;
    }

    public function test_heartbeat_extends_lease_and_publishes_event(): void
    {
        $id = $this->running();
        AgentSession::whereKey($id)->update(['lease_expires_at' => now()->addSeconds(5)]);
        $this->postJson("/api/v1/internal/sessions/$id/heartbeat", [], $this->h())->assertOk();
        $s = AgentSession::find($id);
        $this->assertGreaterThan(now()->addSeconds(80), $s->lease_expires_at);
        $types = array_column($this->events(), 'type');
        $this->assertSame('employee.session.heartbeat', end($types));
    }

    public function test_heartbeat_on_terminal_session_409_no_event(): void
    {
        $id = $this->running();
        $this->postJson("/api/v1/internal/sessions/$id/transition", ['to' => 'completed'], $this->h())->assertOk();
        $n = count($this->events());
        $this->postJson("/api/v1/internal/sessions/$id/heartbeat", [], $this->h())->assertStatus(409);
        $this->postJson('/api/v1/internal/sessions/00000000-0000-0000-0000-000000000000/heartbeat', [], $this->h())->assertStatus(404);
        $this->assertCount($n, $this->events());
    }

    public function test_expire_leases_interrupts_only_overdue_active_sessions_idempotently(): void
    {
        $a = $this->running('BE-001', 'E:/work/a', 'k-a');
        $b = $this->running('BE-002', 'E:/work/b', 'k-b');
        AgentSession::whereKey($a)->update(['lease_expires_at' => now()->subSeconds(10)]);
        $r = $this->postJson('/api/v1/internal/sessions/expire-leases', [], $this->h())->assertOk();
        $this->assertSame([$a], $r->json('data.expired'));
        $this->assertSame('interrupted', AgentSession::find($a)->status);
        $this->assertSame('running', AgentSession::find($b)->status);
        $this->assertDatabaseHas('worktree_locks', ['session_ref' => $a, 'released_at' => null]);
        $this->assertDatabaseHas('execution_recovery_events', ['session_id' => $a, 'action' => 'lease_expired']);
        $again = $this->postJson('/api/v1/internal/sessions/expire-leases', [], $this->h())->assertOk();
        $this->assertSame([], $again->json('data.expired'));
        $this->assertDatabaseCount('execution_recovery_events', 1);
        $interrupted = array_filter($this->events(), fn ($e) => $e['type'] === 'employee.session.interrupted');
        $this->assertCount(1, $interrupted);
    }

    public function test_cost_recorded_once_per_key_and_can_continue_false_at_limit(): void
    {
        $id = $this->running();
        $pid = AgentSession::find($id)->project_id;
        ProjectBudget::create(['project_id' => $pid, 'limit_cents' => 100]);
        $r = $this->postJson("/api/v1/internal/sessions/$id/cost", ['cents' => 60, 'key' => 'c1'], $this->h())->assertOk();
        $this->assertTrue($r->json('data.can_continue'));
        $this->postJson("/api/v1/internal/sessions/$id/cost", ['cents' => 60, 'key' => 'c1'], $this->h())->assertOk();
        $this->assertSame(60, (int) ProjectBudget::where('project_id', $pid)->value('spent_cents'));
        $this->assertSame(60, (int) AgentSession::find($id)->cost_cents);
        $r = $this->postJson("/api/v1/internal/sessions/$id/cost", ['cents' => 50, 'key' => 'c2'], $this->h())->assertOk();
        $this->assertFalse($r->json('data.can_continue'));
        $this->assertSame(110, (int) ProjectBudget::where('project_id', $pid)->value('spent_cents'));
    }

    public function test_cost_cap_of_session_stops_continuation(): void
    {
        $id = $this->running();
        AgentSession::whereKey($id)->update(['budget_cap_cents' => 50]);
        $r = $this->postJson("/api/v1/internal/sessions/$id/cost", ['cents' => 50, 'key' => 'c1'], $this->h())->assertOk();
        $this->assertFalse($r->json('data.can_continue'));
    }

    public function test_logs_append_in_order_and_capped_at_100_per_call(): void
    {
        $id = $this->running();
        $mk = fn (int $from, int $n) => ['lines' => array_map(fn ($i) => ['level' => 'info', 'message' => "m$i"], range($from, $from + $n - 1))];
        $this->postJson("/api/v1/internal/sessions/$id/logs", $mk(1, 100), $this->h())->assertStatus(201);
        $this->postJson("/api/v1/internal/sessions/$id/logs", $mk(101, 101), $this->h())->assertStatus(422);
        $this->postJson("/api/v1/internal/sessions/$id/logs", $mk(101, 2), $this->h())->assertStatus(201);
        $rows = \DB::table('execution_logs')->where('session_id', $id)->orderBy('seq')->pluck('message')->all();
        $this->assertCount(102, $rows);
        $this->assertSame('m1', $rows[0]);
        $this->assertSame('m102', $rows[101]);
    }

    public function test_recovery_event_recorded_with_action(): void
    {
        $id = $this->running();
        $this->postJson("/api/v1/internal/sessions/$id/recovery", ['action' => 'resume', 'reason' => 'dirty worktree, sdk id known'], $this->h())->assertCreated();
        $this->postJson("/api/v1/internal/sessions/$id/recovery", ['action' => 'explode'], $this->h())->assertStatus(422);
        $this->assertDatabaseHas('execution_recovery_events', ['session_id' => $id, 'action' => 'resume']);
        $this->assertDatabaseCount('execution_recovery_events', 1);
    }

    public function test_staff_logs_for_a_malformed_or_unknown_session_id_is_404_not_500(): void
    {
        $this->actingAs(User::factory()->create(['role' => 'manager']), 'sanctum');
        $this->getJson('/api/v1/sessions/not-a-uuid/logs')->assertStatus(404);
        $this->getJson('/api/v1/sessions/00000000-0000-0000-0000-000000000000/logs')->assertStatus(404);
    }

    public function test_internal_list_filters_by_status(): void
    {
        $a = $this->running('BE-001', 'E:/work/a', 'k-a');
        $this->running('BE-002', 'E:/work/b', 'k-b');
        $this->postJson("/api/v1/internal/sessions/$a/transition", ['to' => 'interrupted'], $this->h())->assertOk();
        $r = $this->getJson('/api/v1/internal/sessions?status=interrupted', $this->h())->assertOk();
        $this->assertSame([$a], array_column($r->json('data'), 'id'));
    }

    public function test_staff_endpoints_require_role_and_hide_internal_key_paths(): void
    {
        $id = $this->running();
        $this->postJson("/api/v1/internal/sessions/$id/logs", ['lines' => [['level' => 'info', 'message' => 'hello']]], $this->h())->assertStatus(201);
        $this->getJson('/api/v1/sessions')->assertStatus(401);
        $this->actingAs(User::factory()->create(['role' => 'viewer']), 'sanctum');
        $this->getJson('/api/v1/sessions')->assertStatus(403);
        $this->getJson("/api/v1/sessions/$id/logs")->assertStatus(403);
        $this->actingAs(User::factory()->create(['role' => 'manager']), 'sanctum');
        $r = $this->getJson('/api/v1/sessions')->assertOk();
        $this->assertSame($id, $r->json('data.0.id'));
        $this->assertArrayNotHasKey('idempotency_key', $r->json('data.0'));
        $this->assertSame('hello', $this->getJson("/api/v1/sessions/$id/logs")->assertOk()->json('data.0.message'));
        // a logged-in staff token does not open the internal API
        $this->getJson('/api/v1/internal/sessions')->assertStatus(401);
    }
}
