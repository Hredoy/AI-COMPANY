<?php

namespace Tests\Feature;

use App\Models\AgentSession;
use App\Models\Department;
use App\Models\Employee;
use App\Models\Meeting;
use App\Models\Project;
use App\Models\ProjectBudget;
use App\Models\ProjectMember;
use App\Models\ProjectRepository;
use App\Models\User;
use App\Services\Chat\EmployeeResponder;
use App\Services\Chat\Reply;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Redis;
use Tests\TestCase;

class MeetingTest extends TestCase
{
    use RefreshDatabase;

    private string $stream;

    protected function setUp(): void
    {
        parent::setUp();
        $this->stream = 'aico:events:test:'.bin2hex(random_bytes(4));
        config(['office.stream' => $this->stream, 'chat.responder' => 'scripted']);
    }

    protected function tearDown(): void
    {
        Redis::connection()->client()->executeRaw(['DEL', $this->stream]);
        parent::tearDown();
    }

    /** @return list<array<string,mixed>> */
    private function events(): array
    {
        $raw = Redis::connection()->client()->executeRaw(['XRANGE', $this->stream, '-', '+']);

        return array_map(fn ($e) => json_decode($e[1][1], true), $raw ?: []);
    }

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

    private function emp(Project $p, string $code, bool $member = true, string $status = 'active'): Employee
    {
        $d = Department::firstOrCreate(['key' => 'engineering'], ['name' => 'Engineering']);
        $e = Employee::firstOrCreate(['employee_id' => $code], ['name' => "Name $code", 'role' => 'Developer', 'department_id' => $d->id, 'status' => $status]);
        if ($member) {
            ProjectMember::firstOrCreate(['project_id' => $p->id, 'employee_id' => $e->id]);
        }

        return $e;
    }

    private function create(Project $p, array $over = [])
    {
        return $this->postJson("/api/v1/projects/{$p->id}/meetings", array_merge([
            'title' => 'Sprint plan', 'goal' => 'Plan the login rewrite', 'participants' => ['BE-001', 'BE-002', 'BE-003'], 'rounds' => 2,
        ], $over));
    }

    private function team(Project $p): void
    {
        foreach (['BE-001', 'BE-002', 'BE-003'] as $c) {
            $this->emp($p, $c);
        }
    }

    public function test_create_requires_2_to_8_active_project_member_participants_and_a_goal(): void
    {
        $p = $this->project();
        $this->team($p);
        $this->emp($p, 'BE-009', member: false);
        $this->emp($p, 'BE-008', status: 'inactive');
        $u = $this->as('ceo');
        $this->create($p)->assertCreated()->assertJsonPath('data.status', 'planned')->assertJsonPath('data.rounds', 2)->assertJsonPath('data.participants.0.employee_id', 'BE-001');
        $this->create($p, ['participants' => ['BE-001']])->assertStatus(422);
        $this->create($p, ['participants' => ['BE-001', 'BE-001']])->assertStatus(422);
        $this->create($p, ['participants' => ['BE-001', 'NOPE-001']])->assertStatus(422);
        $this->create($p, ['participants' => ['BE-001', 'BE-009']])->assertStatus(403); // not a project member
        $this->assertDatabaseHas('audit_logs', ['action' => 'project.access.denied', 'actor_id' => $u->id]);
        $this->create($p, ['participants' => ['BE-001', 'BE-008']])->assertStatus(422); // inactive
        $this->create($p, ['goal' => ''])->assertStatus(422);
        $this->create($p, ['rounds' => 9])->assertStatus(422);
        $this->assertDatabaseCount('meetings', 1);
        $this->as('viewer');
        $this->create($p)->assertStatus(403);
    }

    public function test_employee_with_an_active_session_cannot_join_409(): void
    {
        $p = $this->project();
        $this->team($p);
        $repo = ProjectRepository::create(['project_id' => $p->id, 'provider' => 'github', 'full_name' => 'a/b', 'protected_branches' => ['main']]);
        AgentSession::create([
            'employee_id' => Employee::where('employee_id', 'BE-002')->value('id'), 'project_id' => $p->id, 'repository_id' => $repo->id,
            'task_ref' => 'T', 'idempotency_key' => 'k', 'worktree_path' => 'w', 'branch' => 'feature/x', 'status' => 'running',
        ]);
        $this->as('ceo');
        $this->create($p)->assertStatus(409)->assertJsonPath('error.code', 'employee_busy');
        $this->assertDatabaseCount('meetings', 0);
        // a busy employee that starts a session after creation also blocks the start
        AgentSession::query()->update(['status' => 'completed']);
        $id = $this->create($p)->assertCreated()->json('data.id');
        AgentSession::query()->update(['status' => 'running']);
        $this->postJson("/api/v1/meetings/$id/start")->assertStatus(409)->assertJsonPath('error.code', 'employee_busy');
        $this->assertSame('planned', Meeting::find($id)->status);
        $this->assertSame([], $this->events());
    }

    public function test_start_publishes_joined_for_every_participant_and_sets_running(): void
    {
        $p = $this->project();
        $this->team($p);
        $this->as('ceo');
        $id = $this->create($p)->json('data.id');
        $this->assertSame([], $this->events(), 'creating a meeting claims nothing');
        $this->postJson("/api/v1/meetings/$id/start")->assertOk()->assertJsonPath('data.status', 'running');
        $ev = $this->events();
        $this->assertSame(['employee.meeting.joined', 'employee.meeting.joined', 'employee.meeting.joined'], array_column($ev, 'type'));
        $this->assertSame(['BE-001', 'BE-002', 'BE-003'], array_column($ev, 'employee_id'));
        $this->assertSame('meeting-orchestrator', $ev[0]['origin']);
        $this->assertSame('Sprint plan', $ev[0]['data']['title']);
        $this->postJson("/api/v1/meetings/$id/start")->assertStatus(409);
        $this->assertCount(3, $this->events());
    }

    public function test_advance_runs_round_robin_turns_in_order_then_stops_after_the_rounds(): void
    {
        $p = $this->project();
        $this->team($p);
        $this->as('ceo');
        $id = $this->create($p, ['rounds' => 2])->json('data.id');
        $this->postJson("/api/v1/meetings/$id/advance")->assertStatus(409); // not started
        $this->postJson("/api/v1/meetings/$id/start")->assertOk();
        $order = [];
        for ($i = 0; $i < 6; $i++) {
            $r = $this->postJson("/api/v1/meetings/$id/advance")->assertOk();
            $order[] = $r->json('data.message.employee_id').'#'.$r->json('data.message.round');
            $this->assertSame('simulated', $r->json('data.message.source'));
        }
        $this->assertSame(['BE-001#1', 'BE-002#1', 'BE-003#1', 'BE-001#2', 'BE-002#2', 'BE-003#2'], $order);
        $this->assertSame('running', Meeting::find($id)->status, 'the facilitator still has to write the report');
        $this->assertSame('BE-001', $this->getJson("/api/v1/meetings/$id")->json('data.next_speaker'));
        $report = $this->postJson("/api/v1/meetings/$id/advance")->assertOk();
        $this->assertSame('report', $report->json('data.message.kind'));
        $this->assertSame('BE-001', $report->json('data.message.employee_id'));
        $this->assertSame('completed', Meeting::find($id)->status);
        $this->postJson("/api/v1/meetings/$id/advance")->assertStatus(409);
        $m = $this->getJson("/api/v1/meetings/$id")->assertOk()->json('data');
        $this->assertCount(7, $m['messages']);
        $this->assertSame([1, 2, 3, 4, 5, 6, 7], array_column($m['messages'], 'seq'));
        $this->assertSame(7, $m['total_turns']);
    }

    public function test_each_turn_publishes_meeting_turn_and_stores_one_message(): void
    {
        $p = $this->project();
        $this->team($p);
        $this->as('ceo');
        $id = $this->create($p, ['rounds' => 1])->json('data.id');
        $this->postJson("/api/v1/meetings/$id/start")->assertOk();
        $this->postJson("/api/v1/meetings/$id/advance")->assertOk();
        $this->postJson("/api/v1/meetings/$id/advance")->assertOk();
        $turns = array_values(array_filter($this->events(), fn ($e) => $e['type'] === 'employee.meeting.turn'));
        $this->assertSame(
            [['BE-001', true], ['BE-001', false], ['BE-002', true]],
            array_map(fn ($e) => [$e['employee_id'], $e['data']['speaking']], $turns),
            'the floor passes from one speaker to the next',
        );
        $this->assertSame('Sprint plan', $turns[0]['data']['title']);
        $this->assertDatabaseCount('meeting_messages', 2);
    }

    public function test_the_last_turn_releases_the_floor_and_everyone_leaves_when_the_meeting_completes(): void
    {
        $p = $this->project();
        $this->team($p);
        $this->as('ceo');
        $id = $this->create($p, ['rounds' => 1])->json('data.id');
        $this->postJson("/api/v1/meetings/$id/start")->assertOk();
        for ($i = 0; $i < 3; $i++) {
            $this->postJson("/api/v1/meetings/$id/advance")->assertOk();
        }
        $this->assertNotContains('employee.meeting.left', array_column($this->events(), 'type'), 'nobody leaves before the report is written');
        $this->postJson("/api/v1/meetings/$id/advance")->assertOk(); // the facilitator's report turn
        $ev = $this->events();
        $tail = array_slice($ev, -4);
        $this->assertSame(['employee.meeting.turn', 'employee.meeting.left', 'employee.meeting.left', 'employee.meeting.left'], array_column($tail, 'type'));
        $this->assertFalse($tail[0]['data']['speaking']);
        $this->assertSame(['BE-001', 'BE-002', 'BE-003'], array_column(array_slice($tail, 1), 'employee_id'));
    }

    public function test_failed_turn_pauses_with_last_error_and_retry_repeats_it(): void
    {
        $p = $this->project();
        $this->team($p);
        $calls = new \stdClass();
        $calls->n = 0;
        $this->app->instance(EmployeeResponder::class, new class($calls) implements EmployeeResponder {
            public function __construct(private \stdClass $c)
            {
            }

            public function reply(Employee $e, string $system, array $messages, string $kind, array $ctx = []): Reply
            {
                return ++$this->c->n === 2 ? Reply::failed('The runtime is not reachable.') : new Reply("Turn {$this->c->n} by {$e->employee_id}", 'model', 2);
            }
        });
        $this->as('ceo');
        $id = $this->create($p, ['rounds' => 1])->json('data.id');
        $this->postJson("/api/v1/meetings/$id/start")->assertOk();
        $this->postJson("/api/v1/meetings/$id/advance")->assertOk()->assertJsonPath('data.message.source', 'model');
        $bad = $this->postJson("/api/v1/meetings/$id/advance")->assertOk();
        $this->assertSame('failed', $bad->json('data.message.status'));
        $this->assertSame('The runtime is not reachable.', $bad->json('data.meeting.last_error'));
        $this->postJson("/api/v1/meetings/$id/advance")->assertStatus(409)->assertJsonPath('error.code', 'paused');
        $ok = $this->postJson("/api/v1/meetings/$id/retry")->assertOk();
        $this->assertSame('BE-002', $ok->json('data.message.employee_id'), 'the same speaker is asked again');
        $this->assertNull($ok->json('data.meeting.last_error'));
        $this->postJson("/api/v1/meetings/$id/advance")->assertOk();
        $this->postJson("/api/v1/meetings/$id/advance")->assertOk(); // report turn
        $this->assertSame('completed', Meeting::find($id)->status);
        $this->postJson("/api/v1/meetings/$id/retry")->assertStatus(409);
        $statuses = array_column($this->getJson("/api/v1/meetings/$id")->json('data.messages'), 'status');
        $this->assertSame(['ok', 'failed', 'ok', 'ok', 'ok'], $statuses, 'the failure stays in the transcript');
    }

    public function test_budget_exhausted_blocks_start_and_advance_and_costs_are_recorded(): void
    {
        $p = $this->project();
        $this->team($p);
        ProjectBudget::create(['project_id' => $p->id, 'limit_cents' => 5]);
        $this->app->instance(EmployeeResponder::class, new class implements EmployeeResponder {
            public function reply(Employee $e, string $system, array $messages, string $kind, array $ctx = []): Reply
            {
                return new Reply('Spoken.', 'model', 3);
            }
        });
        $this->as('ceo');
        $id = $this->create($p, ['rounds' => 2])->json('data.id');
        $this->postJson("/api/v1/meetings/$id/start")->assertOk();
        $this->postJson("/api/v1/meetings/$id/advance")->assertOk(); // spent 3 of 5
        $this->postJson("/api/v1/meetings/$id/advance")->assertOk(); // spent 6 of 5
        $this->postJson("/api/v1/meetings/$id/advance")->assertStatus(409)->assertJsonPath('error.code', 'budget_exceeded');
        $this->assertSame(6, (int) ProjectBudget::where('project_id', $p->id)->value('spent_cents'));
        $this->assertSame(2, \DB::table('meeting_messages')->where('meeting_id', $id)->count());
    }

    public function test_cancel_publishes_left_for_everyone_and_is_terminal(): void
    {
        $p = $this->project();
        $this->team($p);
        $this->as('manager');
        $id = $this->create($p)->json('data.id');
        $this->postJson("/api/v1/meetings/$id/cancel")->assertOk()->assertJsonPath('data.status', 'cancelled');
        $this->assertSame([], $this->events(), 'a planned meeting never put anyone in a room');
        $id2 = $this->create($p, ['title' => 'Second'])->json('data.id');
        $this->postJson("/api/v1/meetings/$id2/start")->assertOk();
        $this->postJson("/api/v1/meetings/$id2/advance")->assertOk();
        $this->postJson("/api/v1/meetings/$id2/cancel")->assertOk();
        $types = array_column(array_slice($this->events(), -4), 'type');
        $this->assertSame(['employee.meeting.turn', 'employee.meeting.left', 'employee.meeting.left', 'employee.meeting.left'], $types);
        $this->postJson("/api/v1/meetings/$id2/advance")->assertStatus(409);
        $this->postJson("/api/v1/meetings/$id2/cancel")->assertStatus(409);
    }

    public function test_an_abandoned_meeting_is_cancelled_so_nobody_stays_in_a_meeting_forever(): void
    {
        config(['agents.internal_key' => 'test-key', 'chat.meeting_stale_minutes' => 90]);
        $h = ['X-Internal-Key' => 'test-key'];
        $p = $this->project();
        $this->team($p);
        $this->as('ceo');
        $stale = $this->create($p, ['title' => 'Forgotten'])->json('data.id');
        $fresh = $this->create($p, ['title' => 'Active', 'participants' => ['BE-001', 'BE-002']])->json('data.id');
        $planned = $this->create($p, ['title' => 'Never started'])->json('data.id');
        $this->postJson("/api/v1/meetings/$stale/start")->assertOk();
        \DB::table('meetings')->where('id', $stale)->update(['updated_at' => now()->subHours(3)]);
        \DB::table('meetings')->where('id', $planned)->update(['updated_at' => now()->subHours(9)]);
        $this->postJson('/api/v1/internal/meetings/expire-stale')->assertStatus(401);
        $this->assertSame('running', Meeting::find($stale)->status);
        $r = $this->postJson('/api/v1/internal/meetings/expire-stale', [], $h)->assertOk();
        $this->assertSame([$stale], $r->json('data.expired'));
        $this->assertSame('cancelled', Meeting::find($stale)->status);
        $this->assertSame('planned', Meeting::find($planned)->status, 'a meeting that never started put nobody in a room');
        $left = array_values(array_filter($this->events(), fn ($e) => $e['type'] === 'employee.meeting.left'));
        $this->assertSame(['BE-001', 'BE-002', 'BE-003'], array_column($left, 'employee_id'));
        $this->assertSame([], $this->postJson('/api/v1/internal/meetings/expire-stale', [], $h)->json('data.expired'), 'idempotent');
        $this->assertDatabaseHas('audit_logs', ['action' => 'meeting.cancel', 'subject_id' => $stale]);
        $this->postJson("/api/v1/meetings/$fresh/start")->assertOk();
        $this->assertSame([], $this->postJson('/api/v1/internal/meetings/expire-stale', [], $h)->json('data.expired'), 'a recently active meeting is left alone');
    }

    public function test_a_speaker_deactivated_mid_meeting_fails_the_turn_instead_of_speaking(): void
    {
        $p = $this->project();
        $this->team($p);
        $this->as('ceo');
        $id = $this->create($p, ['rounds' => 1])->json('data.id');
        $this->postJson("/api/v1/meetings/$id/start")->assertOk();
        Employee::where('employee_id', 'BE-001')->update(['status' => 'inactive']);
        $r = $this->postJson("/api/v1/meetings/$id/advance")->assertOk();
        $this->assertSame('failed', $r->json('data.message.status'));
        $this->assertStringContainsString('not active', (string) $r->json('data.message.error'));
    }

    public function test_viewer_read_only_and_unknown_ids_404(): void
    {
        $p = $this->project();
        $this->team($p);
        $this->as('ceo');
        $id = $this->create($p)->json('data.id');
        $this->as('viewer');
        $this->getJson("/api/v1/meetings/$id")->assertOk()->assertJsonPath('data.title', 'Sprint plan');
        $this->assertCount(1, $this->getJson('/api/v1/meetings')->json('data'));
        foreach (['start', 'advance', 'retry', 'cancel'] as $a) {
            $this->postJson("/api/v1/meetings/$id/$a")->assertStatus(403);
        }
        $this->getJson('/api/v1/meetings/not-a-uuid')->assertStatus(404);
        $this->getJson('/api/v1/meetings/00000000-0000-0000-0000-000000000000')->assertStatus(404);
    }
}
