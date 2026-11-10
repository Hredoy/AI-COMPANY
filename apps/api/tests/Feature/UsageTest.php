<?php

namespace Tests\Feature;

use App\Models\AgentSession;
use App\Models\Conversation;
use App\Models\Department;
use App\Models\Employee;
use App\Models\Meeting;
use App\Models\Project;
use App\Models\ProjectRepository;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

class UsageTest extends TestCase
{
    use RefreshDatabase;

    private function as(string $role): User
    {
        $u = User::factory()->create(['role' => $role]);
        $this->actingAs($u, 'sanctum');

        return $u;
    }

    private function emp(string $code): Employee
    {
        $d = Department::firstOrCreate(['key' => 'eng'], ['name' => 'Engineering']);

        return Employee::create(['employee_id' => $code, 'name' => "Name $code", 'role' => 'Dev', 'department_id' => $d->id, 'status' => 'active']);
    }

    private function agentRun(Employee $e, Project $p, int $cents, string $when): void
    {
        $repo = ProjectRepository::firstOrCreate(['project_id' => $p->id, 'full_name' => "o/{$p->key}"], ['provider' => 'github', 'default_branch' => 'main', 'protected_branches' => ['main']]);
        AgentSession::create([
            'employee_id' => $e->id, 'project_id' => $p->id, 'repository_id' => $repo->id, 'task_ref' => 'T-'.Str::random(4),
            'idempotency_key' => Str::uuid()->toString(), 'worktree_path' => 'x', 'branch' => 'b', 'status' => 'completed',
            'cost_cents' => $cents, 'created_at' => $when, 'updated_at' => $when,
        ]);
    }

    private function chat(Employee $e, int $cents, string $when): void
    {
        $c = Conversation::firstOrCreate(['kind' => 'direct', 'employee_id' => $e->id]);
        DB::table('conversation_messages')->insert(['id' => Str::uuid(), 'conversation_id' => $c->id, 'seq' => DB::table('conversation_messages')->where('conversation_id', $c->id)->count() + 1,
            'author_type' => 'employee', 'body' => 'hi', 'source' => 'model', 'cost_cents' => $cents, 'created_at' => $when]);
    }

    private function meeting(Employee $e, Project $p, int $cents, string $when): void
    {
        $m = Meeting::create(['project_id' => $p->id, 'title' => 'Sync', 'goal' => 'g']);
        DB::table('meeting_messages')->insert(['id' => Str::uuid(), 'meeting_id' => $m->id, 'seq' => 1, 'employee_id' => $e->id, 'body' => 'x', 'source' => 'model', 'cost_cents' => $cents, 'created_at' => $when]);
    }

    public function test_only_managers_and_above_can_read_usage(): void
    {
        $this->getJson('/api/v1/usage')->assertStatus(401);
        $this->as('viewer');
        $this->getJson('/api/v1/usage')->assertStatus(403);
        $this->as('manager');
        $this->getJson('/api/v1/usage')->assertOk();
    }

    public function test_adds_up_sessions_chat_and_meetings_by_employee_project_source_and_day(): void
    {
        $this->as('ceo');
        $a = $this->emp('BE-001');
        $b = $this->emp('BE-002');
        $erp = Project::create(['key' => 'ERP', 'name' => 'ERP']);
        $web = Project::create(['key' => 'WEB', 'name' => 'WEB']);
        $this->agentRun($a, $erp, 500, '2026-05-02 10:00:00');
        $this->agentRun($a, $web, 200, '2026-05-03 10:00:00');
        $this->agentRun($b, $erp, 100, '2026-05-03 11:00:00');
        $this->chat($a, 30, '2026-05-03 12:00:00');
        $this->meeting($b, $erp, 70, '2026-05-04 09:00:00');

        $r = $this->getJson('/api/v1/usage?from=2026-05-01&to=2026-05-04')->assertOk();

        $this->assertSame(900, $r->json('total_cents'));
        $this->assertSame(['sessions' => 800, 'chat' => 30, 'meetings' => 70], $r->json('by_source'));
        $emp = collect($r->json('by_employee'))->keyBy('employee_id');
        $this->assertSame(730, $emp['BE-001']['cents']);
        $this->assertSame(170, $emp['BE-002']['cents']);
        $this->assertSame('Name BE-001', $emp['BE-001']['name']);
        $this->assertSame('BE-001', $r->json('by_employee.0.employee_id'), 'biggest spender first');
        $proj = collect($r->json('by_project'))->keyBy('project');
        $this->assertSame(670, $proj['ERP']['cents']);
        $this->assertSame(200, $proj['WEB']['cents']);
        $this->assertSame(30, $proj[null]['cents'] ?? $proj['']['cents'] ?? null, 'chat has no project');
        $days = collect($r->json('by_day'))->pluck('cents', 'date')->all();
        $this->assertSame(['2026-05-02' => 500, '2026-05-03' => 330, '2026-05-04' => 70], $days);
    }

    public function test_the_range_is_inclusive_of_both_days_and_excludes_everything_else(): void
    {
        $this->as('ceo');
        $a = $this->emp('BE-001');
        $p = Project::create(['key' => 'ERP', 'name' => 'ERP']);
        $this->agentRun($a, $p, 1, '2026-04-30 23:59:59');
        $this->agentRun($a, $p, 10, '2026-05-01 00:00:00');
        $this->agentRun($a, $p, 100, '2026-05-04 23:59:59');
        $this->agentRun($a, $p, 1000, '2026-05-05 00:00:00');

        $this->assertSame(110, $this->getJson('/api/v1/usage?from=2026-05-01&to=2026-05-04')->json('total_cents'));
    }

    public function test_bad_ranges_are_refused_and_an_empty_range_is_all_zeros(): void
    {
        $this->as('ceo');
        $this->getJson('/api/v1/usage?from=nope')->assertStatus(422);
        $this->getJson('/api/v1/usage?from=2026-05-04&to=2026-05-01')->assertStatus(422);
        $this->getJson('/api/v1/usage?from=2024-01-01&to=2026-05-01')->assertStatus(422);
        $r = $this->getJson('/api/v1/usage?from=2026-05-01&to=2026-05-04')->assertOk();
        $this->assertSame(0, $r->json('total_cents'));
        $this->assertSame([], $r->json('by_employee'));
        $this->assertSame(['sessions' => 0, 'chat' => 0, 'meetings' => 0], $r->json('by_source'));
    }
}
