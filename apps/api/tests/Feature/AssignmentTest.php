<?php

namespace Tests\Feature;

use App\Models\Department;
use App\Models\Employee;
use App\Models\Project;
use App\Models\ProjectMember;
use App\Models\Task;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Redis;
use Tests\TestCase;

class AssignmentTest extends TestCase
{
    use RefreshDatabase;

    private string $stream;

    protected function setUp(): void
    {
        parent::setUp();
        $this->stream = 'aico:events:test:'.bin2hex(random_bytes(4));
        config(['office.stream' => $this->stream]);
    }

    protected function tearDown(): void
    {
        Redis::connection()->client()->executeRaw(['DEL', $this->stream]);
        parent::tearDown();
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

    private function emp(Project $p, string $code, string $dept = 'engineering', string $seniority = 'mid', string $status = 'active', bool $member = true): Employee
    {
        $d = Department::firstOrCreate(['key' => $dept], ['name' => ucfirst($dept)]);
        $e = Employee::create(['employee_id' => $code, 'name' => $code, 'role' => 'Dev', 'department_id' => $d->id, 'status' => $status, 'seniority' => $seniority]);
        if ($member) {
            ProjectMember::create(['project_id' => $p->id, 'employee_id' => $e->id]);
        }

        return $e;
    }

    private function task(Project $p, array $over = []): string
    {
        return $this->postJson("/api/v1/projects/{$p->id}/tasks", array_merge(['title' => 'Fix login', 'description' => 'desc', 'task_class' => 'coding'], $over))->assertCreated()->json('data.id');
    }

    private function assign(string $taskId, array $body)
    {
        return $this->postJson("/api/v1/tasks/$taskId/assign", $body);
    }

    public function test_ceo_assigns_explicitly_from_created_with_implicit_plan(): void
    {
        $p = $this->project();
        $e = $this->emp($p, 'BE-001');
        $u = $this->as('ceo');
        $id = $this->task($p, ['description' => 'Users cannot log in']);
        $this->assign($id, ['employee_id' => 'BE-001'])->assertOk()
            ->assertJsonPath('data.status', 'assigned')->assertJsonPath('data.assignee', 'BE-001')->assertJsonPath('data.assignment_source', 'ceo')
            ->assertJsonPath('data.plan', 'Users cannot log in');
        $this->assertDatabaseHas('task_assignments', ['task_id' => $id, 'employee_id' => $e->id, 'no' => 1, 'source' => 'ceo', 'released_at' => null]);
        $this->assertDatabaseHas('audit_logs', ['action' => 'task.assign', 'actor_id' => $u->id, 'subject_id' => $id]);
        $types = \DB::table('task_events')->where('task_id', $id)->orderBy('id')->pluck('type')->all();
        $this->assertSame(['created', 'planned', 'assigned'], $types);
        $planned = \DB::table('task_events')->where('task_id', $id)->where('type', 'planned')->value('meta');
        $this->assertStringContainsString('implicit', (string) $planned);
    }

    public function test_assign_requires_role_and_a_target(): void
    {
        $p = $this->project();
        $this->emp($p, 'BE-001');
        $this->as('ceo');
        $id = $this->task($p);
        $this->assign($id, [])->assertStatus(422);
        $this->assign($id, ['employee_id' => 'NOPE-001'])->assertStatus(422);
        $this->as('viewer');
        $this->assign($id, ['employee_id' => 'BE-001'])->assertStatus(403);
        $this->assertNull(Task::find($id)->assignee_employee_id);
    }

    public function test_non_member_or_inactive_employee_refused_and_audited(): void
    {
        $p = $this->project();
        $this->emp($p, 'FE-001', member: false);
        $this->emp($p, 'BE-002', status: 'inactive');
        $this->as('ceo');
        $id = $this->task($p);
        $this->assign($id, ['employee_id' => 'FE-001'])->assertStatus(403);
        $this->assertDatabaseHas('audit_logs', ['action' => 'project.access.denied', 'outcome' => 'denied']);
        $this->assign($id, ['employee_id' => 'BE-002'])->assertStatus(422);
        $this->assertSame('created', Task::find($id)->status);
        $this->assertDatabaseCount('task_assignments', 0);
    }

    public function test_manager_cannot_override_ceo_and_auto_cannot_override_manager(): void
    {
        $p = $this->project();
        $this->emp($p, 'BE-001');
        $this->emp($p, 'BE-002');
        $this->as('ceo');
        $id = $this->task($p);
        $this->assign($id, ['employee_id' => 'BE-001'])->assertOk();
        $this->as('manager');
        $this->assign($id, ['employee_id' => 'BE-002'])->assertStatus(409)->assertJsonPath('error.code', 'precedence');
        $this->assign($id, ['auto' => true])->assertStatus(409)->assertJsonPath('error.code', 'precedence');
        $this->assertSame('BE-001', Task::find($id)->load('assignee')->assignee->employee_id);

        $id2 = $this->task($p, ['title' => 'Second']);
        $this->assign($id2, ['employee_id' => 'BE-001'])->assertOk()->assertJsonPath('data.assignment_source', 'manager');
        $this->assign($id2, ['auto' => true])->assertStatus(409)->assertJsonPath('error.code', 'precedence'); // auto never overrides an explicit pick
        $this->as('ceo');
        $this->assign($id2, ['employee_id' => 'BE-002'])->assertOk()->assertJsonPath('data.assignment_source', 'ceo'); // ceo overrides manager
    }

    public function test_ceo_can_reassign_and_history_keeps_both_rows(): void
    {
        $p = $this->project();
        $a = $this->emp($p, 'BE-001');
        $b = $this->emp($p, 'BE-002');
        $this->as('ceo');
        $id = $this->task($p);
        $this->assign($id, ['employee_id' => 'BE-001'])->assertOk();
        $this->assign($id, ['employee_id' => 'BE-002'])->assertOk()->assertJsonPath('data.assignee', 'BE-002')->assertJsonPath('data.status', 'assigned');
        $rows = \DB::table('task_assignments')->where('task_id', $id)->orderBy('no')->get();
        $this->assertCount(2, $rows);
        $this->assertNotNull($rows[0]->released_at);
        $this->assertNull($rows[1]->released_at);
        $this->assertSame([$a->id, $b->id], $rows->pluck('employee_id')->all());
        $this->assertSame(2, (int) Task::find($id)->assignment_no);
    }

    public function test_started_or_finished_tasks_cannot_be_reassigned(): void
    {
        $p = $this->project();
        $this->emp($p, 'BE-001');
        $this->emp($p, 'BE-002');
        $this->as('ceo');
        $id = $this->task($p);
        $this->assign($id, ['employee_id' => 'BE-001'])->assertOk();
        Task::whereKey($id)->update(['status' => 'running']);
        $this->assign($id, ['employee_id' => 'BE-002'])->assertStatus(409)->assertJsonPath('error.code', 'invalid_transition');
        $this->assertDatabaseCount('task_assignments', 1);
    }

    public function test_auto_picks_fewest_open_tasks_then_seniority_then_id_and_stores_reason(): void
    {
        $p = $this->project();
        $this->emp($p, 'BE-001', seniority: 'mid');
        $this->emp($p, 'BE-002', seniority: 'senior');
        $this->emp($p, 'BE-003', seniority: 'senior');
        $this->as('manager');
        // tie on zero open tasks -> senior beats mid, then lower id: BE-002
        $t1 = $this->task($p, ['title' => 'T1']);
        $this->assign($t1, ['auto' => true])->assertOk()->assertJsonPath('data.assignee', 'BE-002')->assertJsonPath('data.assignment_source', 'auto');
        // BE-002 now has 1 open task -> BE-003 (senior, zero open)
        $t2 = $this->task($p, ['title' => 'T2']);
        $this->assign($t2, ['auto' => true])->assertOk()->assertJsonPath('data.assignee', 'BE-003');
        // now BE-001 (mid, zero open) has the fewest
        $t3 = $this->task($p, ['title' => 'T3']);
        $this->assign($t3, ['auto' => true])->assertOk()->assertJsonPath('data.assignee', 'BE-001');
        $reason = \DB::table('task_assignments')->where('task_id', $t3)->value('reason');
        $this->assertStringContainsString('0 open', (string) $reason);
        $this->assertStringContainsString('3 candidates', (string) $reason);
    }

    public function test_auto_uses_department_for_task_class_and_skips_a_failed_assignee(): void
    {
        $p = $this->project();
        $this->emp($p, 'BE-001');
        $this->emp($p, 'QA-001', dept: 'qa');
        $this->emp($p, 'BE-002');
        $this->as('ceo');
        $q = $this->task($p, ['task_class' => 'qa', 'title' => 'Verify']);
        $this->assign($q, ['auto' => true])->assertOk()->assertJsonPath('data.assignee', 'QA-001');

        $c = $this->task($p, ['title' => 'Code']);
        $this->assign($c, ['auto' => true])->assertOk()->assertJsonPath('data.assignee', 'BE-001');
        Task::whereKey($c)->update(['last_failure' => 'auth']); // last attempt by BE-001 failed
        \DB::table('task_assignments')->where('task_id', $c)->delete();
        $this->assign($c, ['auto' => true])->assertOk()->assertJsonPath('data.assignee', 'BE-002');
    }

    public function test_auto_with_no_candidate_is_409_and_changes_nothing(): void
    {
        $p = $this->project();
        $this->emp($p, 'QA-001', dept: 'qa'); // no engineers
        $this->emp($p, 'BE-009', member: false);
        $this->emp($p, 'BE-008', status: 'inactive');
        $this->as('ceo');
        $id = $this->task($p);
        $this->assign($id, ['auto' => true])->assertStatus(409)->assertJsonPath('error.code', 'no_candidate');
        $t = Task::find($id);
        $this->assertSame('created', $t->status);
        $this->assertNull($t->assignee_employee_id);
        $this->assertDatabaseCount('task_assignments', 0);
    }

    public function test_repeated_assignment_to_the_same_person_leaves_exactly_one_open_row(): void
    {
        $p = $this->project();
        $this->emp($p, 'BE-001');
        $this->as('ceo');
        $id = $this->task($p);
        $this->assign($id, ['employee_id' => 'BE-001'])->assertOk();
        $this->assign($id, ['employee_id' => 'BE-001'])->assertOk();
        $this->assertSame(1, \DB::table('task_assignments')->where('task_id', $id)->whereNull('released_at')->count());
        $this->assertSame(2, \DB::table('task_assignments')->where('task_id', $id)->count());
    }

    public function test_the_api_exposes_the_reason_for_the_current_assignment_in_show_and_list(): void
    {
        $p = $this->project();
        $this->emp($p, 'BE-001');
        $this->as('manager');
        $id = $this->task($p);
        $this->assertNull($this->getJson("/api/v1/tasks/$id")->json('data.assignment_reason'));
        $this->assign($id, ['auto' => true])->assertOk()->assertJsonPath('data.assignment_source', 'auto');
        $this->assertStringContainsString('open tasks', (string) $this->getJson("/api/v1/tasks/$id")->json('data.assignment_reason'));
        $this->assertStringContainsString('BE-001', (string) $this->getJson('/api/v1/tasks')->json('data.0.assignment_reason'));
        $this->as('ceo');
        $this->assign($id, ['employee_id' => 'BE-001'])->assertOk();
        $this->assertNull($this->getJson("/api/v1/tasks/$id")->json('data.assignment_reason'), 'an explicit pick has no auto reason');
    }

    public function test_assign_publishes_no_office_event(): void
    {
        $p = $this->project();
        $this->emp($p, 'BE-001');
        $this->as('ceo');
        $id = $this->task($p);
        $this->assign($id, ['employee_id' => 'BE-001'])->assertOk();
        $raw = Redis::connection()->client()->executeRaw(['XRANGE', $this->stream, '-', '+']);
        $this->assertEmpty($raw, 'an assignment alone must never claim the employee is working');
    }
}
