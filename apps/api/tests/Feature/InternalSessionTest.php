<?php

namespace Tests\Feature;

use App\Models\AgentSession;
use App\Models\Department;
use App\Models\Employee;
use App\Models\Project;
use App\Models\ProjectBudget;
use App\Models\ProjectMember;
use App\Models\ProjectRepository;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Redis;
use Tests\TestCase;

class InternalSessionTest extends TestCase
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

    private function events(): array
    {
        $raw = Redis::connection()->client()->executeRaw(['XRANGE', $this->stream, '-', '+']);

        return array_map(fn ($e) => json_decode($e[1][1], true), $raw ?: []);
    }

    private function h(): array
    {
        return ['X-Internal-Key' => 'test-key'];
    }

    private function world(string $code = 'BE-001', bool $member = true): array
    {
        $p = Project::firstOrCreate(['key' => 'ERP'], ['name' => 'ERP']);
        $r = ProjectRepository::firstOrCreate(['project_id' => $p->id, 'full_name' => 'acme/erp'], ['provider' => 'github', 'protected_branches' => ['main'], 'local_path' => 'E:/repos/erp']);
        $d = Department::firstOrCreate(['key' => 'eng'], ['name' => 'Engineering']);
        $e = Employee::create(['employee_id' => $code, 'name' => $code, 'role' => 'Dev', 'department_id' => $d->id, 'status' => 'active']);
        if ($member) {
            ProjectMember::create(['project_id' => $p->id, 'employee_id' => $e->id]);
        }

        return [$p, $r, $e];
    }

    private function spec($r, string $code = 'BE-001', array $over = []): array
    {
        return array_merge([
            'employee_id' => $code, 'repository_id' => $r->id, 'task_ref' => 'ERP-1', 'idempotency_key' => 'job-1',
            'worktree_path' => 'E:/work/erp/wt1', 'branch' => 'feature/erp-1',
        ], $over);
    }

    private function start(array $spec)
    {
        return $this->postJson('/api/v1/internal/sessions', $spec, $this->h());
    }

    private function go(string $id, string $to, array $extra = [])
    {
        return $this->postJson("/api/v1/internal/sessions/$id/transition", ['to' => $to] + $extra, $this->h());
    }

    public function test_internal_key_required_and_empty_server_key_fails_closed(): void
    {
        [, $r] = $this->world();
        $this->postJson('/api/v1/internal/sessions', $this->spec($r))->assertStatus(401);
        $this->postJson('/api/v1/internal/sessions', $this->spec($r), ['X-Internal-Key' => 'wrong'])->assertStatus(401);
        config(['agents.internal_key' => '']);
        $this->postJson('/api/v1/internal/sessions', $this->spec($r), ['X-Internal-Key' => ''])->assertStatus(401);
        $this->postJson('/api/v1/internal/sessions', $this->spec($r), ['X-Internal-Key' => 'test-key'])->assertStatus(401);
        $this->assertDatabaseCount('agent_sessions', 0);
    }

    public function test_start_creates_session_locks_worktree_and_is_idempotent(): void
    {
        [, $r] = $this->world();
        $a = $this->start($this->spec($r))->assertCreated()->assertJsonPath('data.status', 'starting')->assertJsonPath('data.idempotent_replay', false);
        $b = $this->start($this->spec($r))->assertOk()->assertJsonPath('data.idempotent_replay', true);
        $this->assertSame($a->json('data.id'), $b->json('data.id'));
        $this->assertDatabaseCount('agent_sessions', 1);
        $this->assertDatabaseCount('worktree_locks', 1);
        $s = AgentSession::first();
        $this->assertNotNull($s->worktree_lock_id);
        $this->assertDatabaseHas('worktree_locks', ['id' => $s->worktree_lock_id, 'session_ref' => $s->id, 'released_at' => null]);
    }

    public function test_non_member_refused_403_audited_nothing_created(): void
    {
        [, $r] = $this->world('BE-001', false);
        $this->start($this->spec($r))->assertStatus(403);
        $this->assertDatabaseHas('audit_logs', ['action' => 'project.access.denied', 'outcome' => 'denied']);
        $this->assertDatabaseCount('agent_sessions', 0);
        $this->assertDatabaseCount('worktree_locks', 0);
    }

    public function test_budget_at_limit_refused_409(): void
    {
        [$p, $r] = $this->world();
        ProjectBudget::create(['project_id' => $p->id, 'limit_cents' => 1000, 'spent_cents' => 1000]);
        $this->start($this->spec($r))->assertStatus(409)->assertJsonPath('error.code', 'budget_exceeded');
        $this->assertDatabaseCount('agent_sessions', 0);
        $this->assertDatabaseCount('worktree_locks', 0);
    }

    public function test_busy_worktree_refused_409(): void
    {
        [, $r] = $this->world();
        $this->start($this->spec($r))->assertCreated();
        $this->start($this->spec($r, 'BE-001', ['idempotency_key' => 'job-2']))->assertStatus(409)->assertJsonPath('error.code', 'worktree_busy');
        $this->assertDatabaseCount('agent_sessions', 1);
    }

    public function test_inactive_employee_422(): void
    {
        [, $r, $e] = $this->world();
        $e->update(['status' => 'inactive']);
        $this->start($this->spec($r))->assertStatus(422);
        $this->start($this->spec($r, 'NOPE-001'))->assertStatus(422);
        $this->assertDatabaseCount('agent_sessions', 0);
    }

    public function test_valid_transitions_publish_matching_events(): void
    {
        [, $r] = $this->world();
        $id = $this->start($this->spec($r))->json('data.id');
        $this->assertCount(0, $this->events(), 'starting alone claims nothing');
        $this->go($id, 'running')->assertOk()->assertJsonPath('data.status', 'running');
        $this->go($id, 'blocked', ['reason' => 'needs API key'])->assertOk();
        $this->go($id, 'running')->assertOk();
        $this->go($id, 'waiting', ['reason' => 'rate_limited'])->assertOk();
        $this->go($id, 'running')->assertOk();
        $this->go($id, 'completed')->assertOk();
        $types = array_column($this->events(), 'type');
        $this->assertSame([
            'employee.session.started', 'employee.task.blocked', 'employee.task.unblocked',
            'employee.session.waiting', 'employee.session.recovered', 'employee.session.completed',
        ], $types);
        $first = $this->events()[0];
        $this->assertSame('worker-manager', $first['origin']);
        $this->assertSame('BE-001', $first['employee_id']);
        $this->assertSame('ERP-1', $first['data']['task_ref']);
        $this->assertSame('ERP', $first['data']['project_key']);
        $this->assertSame('needs API key', $this->events()[1]['data']['reason']);
        $this->assertDatabaseHas('audit_logs', ['action' => 'session.transition', 'subject_id' => $id]);
    }

    public function test_invalid_transition_409_no_event(): void
    {
        [, $r] = $this->world();
        $id = $this->start($this->spec($r))->json('data.id');
        $this->go($id, 'completed')->assertStatus(409)->assertJsonPath('error.code', 'invalid_transition');
        $this->go($id, 'bogus')->assertStatus(422);
        $this->go($id, 'running')->assertOk();
        $this->go($id, 'completed')->assertOk();
        $n = count($this->events());
        $this->go($id, 'running')->assertStatus(409);
        $this->assertCount($n, $this->events());
    }

    public function test_terminal_transition_releases_lock_interrupted_keeps_it(): void
    {
        [, $r] = $this->world();
        $id = $this->start($this->spec($r))->json('data.id');
        $this->go($id, 'running')->assertOk();
        $this->go($id, 'interrupted')->assertOk();
        $this->assertDatabaseHas('worktree_locks', ['session_ref' => $id, 'released_at' => null]);
        $this->start($this->spec($r, 'BE-001', ['idempotency_key' => 'job-2']))->assertStatus(409);
        $this->go($id, 'running')->assertOk();
        $this->go($id, 'failed', ['reason' => 'boom'])->assertOk();
        $this->assertDatabaseMissing('worktree_locks', ['session_ref' => $id, 'released_at' => null]);
        $this->assertNotNull(AgentSession::find($id)->ended_at);
        $this->start($this->spec($r, 'BE-001', ['idempotency_key' => 'job-2']))->assertCreated();
        $ev = collect($this->events());
        $this->assertSame('boom', $ev->firstWhere('type', 'employee.session.failed')['data']['reason']);
    }

    public function test_starting_can_fail_and_releases_lock(): void
    {
        [, $r] = $this->world();
        $id = $this->start($this->spec($r))->json('data.id');
        $this->go($id, 'failed', ['reason' => 'startup'])->assertOk();
        $this->assertDatabaseMissing('worktree_locks', ['session_ref' => $id, 'released_at' => null]);
    }

    public function test_event_publish_failure_does_not_fail_the_transition_or_heartbeat(): void
    {
        [, $r] = $this->world();
        $id = $this->start($this->spec($r))->json('data.id');
        $this->app->instance(\App\Services\EventPublisher::class, new class extends \App\Services\EventPublisher {
            public function publish(string $type, string $employeeCode, array $data, string $origin, ?string $id = null): string
            {
                throw new \RuntimeException('redis is down');
            }
        });
        $this->go($id, 'running')->assertOk()->assertJsonPath('data.status', 'running');
        $this->postJson("/api/v1/internal/sessions/$id/heartbeat", [], $this->h())->assertOk();
        $this->assertSame('running', AgentSession::find($id)->status);
        $this->go($id, 'running')->assertStatus(409); // the worker must never see a 5xx for work that was committed
    }

    public function test_unknown_session_404(): void
    {
        $this->go('00000000-0000-0000-0000-000000000000', 'running')->assertStatus(404);
        $this->go('not-a-uuid', 'running')->assertStatus(404);
        $this->assertCount(0, $this->events());
    }
}
