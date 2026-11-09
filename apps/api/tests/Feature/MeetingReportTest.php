<?php

namespace Tests\Feature;

use App\Models\Department;
use App\Models\Employee;
use App\Models\Meeting;
use App\Models\Project;
use App\Models\ProjectMember;
use App\Models\Task;
use App\Models\User;
use App\Services\Chat\EmployeeResponder;
use App\Services\Chat\Reply;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Redis;
use Tests\TestCase;

class MeetingReportTest extends TestCase
{
    use RefreshDatabase;

    private string $stream;

    private const VALID = ['summary' => 'We will rewrite login in two steps.', 'decisions' => ['Use sessions, not JWT'], 'action_items' => [['title' => 'Rewrite login endpoint', 'task_class' => 'coding'], ['title' => 'Verify login rewrite', 'task_class' => 'qa']]];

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

    private function as(string $role): User
    {
        $u = User::factory()->create(['role' => $role]);
        $this->actingAs($u, 'sanctum');

        return $u;
    }

    /** Binds a responder whose report turn says exactly $reportText (null = the scripted one). */
    private function reportSays(?string $reportText, ?\stdClass $calls = null): void
    {
        if ($reportText === null) {
            return;
        }
        $this->app->instance(EmployeeResponder::class, new class($reportText, $calls) implements EmployeeResponder {
            public function __construct(private string $text, private ?\stdClass $calls)
            {
            }

            public function reply(Employee $e, string $system, array $messages, string $kind, array $ctx = []): Reply
            {
                if ($kind === 'report') {
                    $this->calls->reports = ($this->calls->reports ?? 0) + 1;
                    if (str_starts_with($this->text, 'FAIL_ONCE') && $this->calls->reports === 1) {
                        return Reply::failed('The runtime is not reachable.');
                    }

                    return new Reply(preg_replace('/^FAIL_ONCE/', '', $this->text), 'model', 1);
                }

                return new Reply("Point from {$e->employee_id}.", 'model', 0);
            }
        });
    }

    /** Creates, starts and runs a 3-person, 1-round meeting to completion. @return array{0: string, 1: Project} */
    private function finishedMeeting(?string $reportText = null): array
    {
        $this->reportSays($reportText, new \stdClass());
        $p = Project::firstOrCreate(['key' => 'ERP'], ['name' => 'ERP']);
        $d = Department::firstOrCreate(['key' => 'engineering'], ['name' => 'Engineering']);
        foreach (['BE-001', 'BE-002', 'BE-003'] as $c) {
            $e = Employee::firstOrCreate(['employee_id' => $c], ['name' => "Name $c", 'role' => 'Developer', 'department_id' => $d->id, 'status' => 'active']);
            ProjectMember::firstOrCreate(['project_id' => $p->id, 'employee_id' => $e->id]);
        }
        $this->as('ceo');
        $id = $this->postJson("/api/v1/projects/{$p->id}/meetings", ['title' => 'Login rewrite', 'goal' => 'Decide how to rewrite login', 'participants' => ['BE-001', 'BE-002', 'BE-003'], 'rounds' => 1])->assertCreated()->json('data.id');
        $this->postJson("/api/v1/meetings/$id/start")->assertOk();
        for ($i = 0; $i < 4; $i++) {
            $this->postJson("/api/v1/meetings/$id/advance")->assertOk();
        }

        return [$id, $p];
    }

    public function test_facilitator_turn_creates_a_pending_approval_report_from_valid_json(): void
    {
        [$id] = $this->finishedMeeting(json_encode(self::VALID));
        $m = $this->getJson("/api/v1/meetings/$id")->assertOk()->json('data');
        $this->assertSame('completed', $m['status']);
        $this->assertSame('pending_approval', $m['report']['status']);
        $this->assertSame('We will rewrite login in two steps.', $m['report']['summary']);
        $this->assertSame(['Use sessions, not JWT'], $m['report']['decisions']);
        $this->assertSame('Rewrite login endpoint', $m['report']['action_items'][0]['title']);
        $this->assertSame('model', $m['report']['source']);
        $this->assertSame('report', end($m['messages'])['kind']);
        $this->assertSame([], $m['report']['created_task_ids']);
    }

    public function test_scripted_reports_are_marked_simulated(): void
    {
        [$id] = $this->finishedMeeting();
        $r = $this->getJson("/api/v1/meetings/$id")->json('data.report');
        $this->assertSame('pending_approval', $r['status']);
        $this->assertSame('simulated', $r['source']);
        $this->assertStringContainsString('Simulated', $r['summary']);
    }

    public function test_json_inside_a_markdown_fence_is_accepted(): void
    {
        [$id] = $this->finishedMeeting("Here is the report:\n```json\n".json_encode(self::VALID)."\n```\n");
        $this->assertSame('pending_approval', $this->getJson("/api/v1/meetings/$id")->json('data.report.status'));
    }

    public function test_malformed_json_leaves_a_draft_with_the_raw_text(): void
    {
        [$id] = $this->finishedMeeting('We talked a lot and decided things, no JSON here.');
        $r = $this->getJson("/api/v1/meetings/$id")->json('data.report');
        $this->assertSame('draft', $r['status']);
        $this->assertSame('We talked a lot and decided things, no JSON here.', $r['raw']);
        $this->assertSame('', $r['summary']);
        $this->postJson("/api/v1/meetings/$id/report/approve")->assertStatus(409)->assertJsonPath('error.code', 'report_not_ready');
        // the CEO fixes it by hand and it becomes approvable
        $this->patchJson("/api/v1/meetings/$id/report", self::VALID)->assertOk()->assertJsonPath('data.status', 'pending_approval')->assertJsonPath('data.source', 'human');
        $this->postJson("/api/v1/meetings/$id/report/approve")->assertOk();
    }

    public function test_schema_violations_in_model_output_make_a_draft_not_a_report(): void
    {
        $bad = ['summary' => 'x', 'decisions' => 'not a list', 'action_items' => [['title' => 'T', 'task_class' => 'deploy']]];
        [$id] = $this->finishedMeeting(json_encode($bad));
        $this->assertSame('draft', $this->getJson("/api/v1/meetings/$id")->json('data.report.status'));
    }

    public function test_only_the_ceo_approves_or_rejects_manager_gets_403(): void
    {
        [$id] = $this->finishedMeeting(json_encode(self::VALID));
        $this->as('manager');
        $this->postJson("/api/v1/meetings/$id/report/approve")->assertStatus(403);
        $this->postJson("/api/v1/meetings/$id/report/reject")->assertStatus(403);
        $this->as('admin');
        $this->postJson("/api/v1/meetings/$id/report/approve")->assertStatus(403);
        $this->as('viewer');
        $this->postJson("/api/v1/meetings/$id/report/approve")->assertStatus(403);
        $this->assertDatabaseCount('tasks', 0);
        $this->assertSame('pending_approval', $this->getJson("/api/v1/meetings/$id")->json('data.report.status'));
    }

    public function test_no_tasks_exist_before_approval(): void
    {
        $this->finishedMeeting(json_encode(self::VALID));
        $this->assertDatabaseCount('tasks', 0);
    }

    public function test_approval_creates_tasks_once_with_origin_meeting_and_links_back(): void
    {
        [$id, $p] = $this->finishedMeeting(json_encode(self::VALID));
        $ceo = $this->as('ceo');
        $r = $this->postJson("/api/v1/meetings/$id/report/approve")->assertOk();
        $this->assertSame('approved', $r->json('data.report.status'));
        $tasks = Task::orderBy('title')->get();
        $this->assertCount(2, $tasks);
        $this->assertSame(['Rewrite login endpoint', 'Verify login rewrite'], $tasks->pluck('title')->all());
        $this->assertSame(['coding', 'qa'], $tasks->pluck('task_class')->all());
        foreach ($tasks as $t) {
            $this->assertSame('meeting', $t->origin);
            $this->assertSame('created', $t->status);
            $this->assertSame($p->id, $t->project_id);
            $this->assertStringContainsString('Login rewrite', (string) $t->description);
        }
        $this->assertEqualsCanonicalizing($tasks->pluck('id')->all(), $r->json('data.report.created_task_ids'));
        $meta = \DB::table('task_events')->where('task_id', $tasks[0]->id)->where('type', 'from_meeting')->value('meta');
        $this->assertStringContainsString($id, (string) $meta);
        $this->assertDatabaseHas('audit_logs', ['action' => 'meeting.report.approve', 'actor_id' => $ceo->id, 'subject_id' => $id]);
        $this->assertSame($ceo->id, Meeting::find($id)->report?->decided_by ?? \DB::table('meeting_reports')->where('meeting_id', $id)->value('decided_by'));
    }

    public function test_approving_twice_returns_the_same_tasks(): void
    {
        [$id] = $this->finishedMeeting(json_encode(self::VALID));
        $a = $this->postJson("/api/v1/meetings/$id/report/approve")->assertOk()->json('data.report.created_task_ids');
        $b = $this->postJson("/api/v1/meetings/$id/report/approve")->assertOk()->json('data.report.created_task_ids');
        $this->assertSame($a, $b);
        $this->assertDatabaseCount('tasks', 2);
    }

    public function test_rejection_creates_no_tasks_and_cannot_be_approved_later(): void
    {
        [$id] = $this->finishedMeeting(json_encode(self::VALID));
        $this->postJson("/api/v1/meetings/$id/report/reject", ['reason' => 'not now'])->assertOk()->assertJsonPath('data.report.status', 'rejected');
        $this->assertDatabaseCount('tasks', 0);
        $this->postJson("/api/v1/meetings/$id/report/approve")->assertStatus(409)->assertJsonPath('error.code', 'report_not_ready');
        $this->postJson("/api/v1/meetings/$id/report/reject")->assertOk(); // repeating a rejection is harmless
        $this->assertDatabaseCount('tasks', 0);
    }

    public function test_an_approved_report_cannot_be_rejected(): void
    {
        [$id] = $this->finishedMeeting(json_encode(self::VALID));
        $this->postJson("/api/v1/meetings/$id/report/approve")->assertOk();
        $this->postJson("/api/v1/meetings/$id/report/reject")->assertStatus(409);
        $this->assertDatabaseCount('tasks', 2);
    }

    public function test_editing_is_refused_after_a_decision(): void
    {
        [$id] = $this->finishedMeeting(json_encode(self::VALID));
        $this->patchJson("/api/v1/meetings/$id/report", ['summary' => 'Edited', 'decisions' => [], 'action_items' => []])->assertOk()->assertJsonPath('data.summary', 'Edited');
        $this->postJson("/api/v1/meetings/$id/report/approve")->assertOk();
        $this->patchJson("/api/v1/meetings/$id/report", self::VALID)->assertStatus(409);
        $this->as('viewer');
        $this->patchJson("/api/v1/meetings/$id/report", self::VALID)->assertStatus(403);
    }

    public function test_action_items_are_validated_and_capped(): void
    {
        [$id] = $this->finishedMeeting(json_encode(self::VALID));
        $items = fn (int $n) => array_map(fn ($i) => ['title' => "Item $i", 'task_class' => 'coding'], range(1, $n));
        $this->patchJson("/api/v1/meetings/$id/report", ['summary' => 's', 'decisions' => [], 'action_items' => $items(11)])->assertStatus(422);
        $this->patchJson("/api/v1/meetings/$id/report", ['summary' => 's', 'decisions' => [], 'action_items' => [['title' => '', 'task_class' => 'coding']]])->assertStatus(422);
        $this->patchJson("/api/v1/meetings/$id/report", ['summary' => 's', 'decisions' => [], 'action_items' => [['title' => 'x', 'task_class' => 'deploy']]])->assertStatus(422);
        $this->patchJson("/api/v1/meetings/$id/report", ['summary' => '', 'decisions' => [], 'action_items' => []])->assertStatus(422);
        $this->patchJson("/api/v1/meetings/$id/report", ['summary' => 's', 'decisions' => [], 'action_items' => $items(10)])->assertOk();
    }

    public function test_approve_without_a_report_is_409_and_unknown_meeting_is_404(): void
    {
        $p = Project::create(['key' => 'ERP', 'name' => 'ERP']);
        $d = Department::create(['key' => 'engineering', 'name' => 'Engineering']);
        foreach (['BE-001', 'BE-002'] as $c) {
            $e = Employee::create(['employee_id' => $c, 'name' => $c, 'role' => 'Dev', 'department_id' => $d->id, 'status' => 'active']);
            ProjectMember::create(['project_id' => $p->id, 'employee_id' => $e->id]);
        }
        $this->as('ceo');
        $id = $this->postJson("/api/v1/projects/{$p->id}/meetings", ['title' => 'T', 'goal' => 'G', 'participants' => ['BE-001', 'BE-002']])->json('data.id');
        $this->postJson("/api/v1/meetings/$id/report/approve")->assertStatus(409)->assertJsonPath('error.code', 'report_not_ready');
        $this->patchJson("/api/v1/meetings/$id/report", self::VALID)->assertStatus(409);
        $this->postJson('/api/v1/meetings/00000000-0000-0000-0000-000000000000/report/approve')->assertStatus(404);
        $this->assertDatabaseCount('tasks', 0);
    }

    public function test_a_failed_report_turn_pauses_and_retry_writes_the_report(): void
    {
        $this->reportSays('FAIL_ONCE'.json_encode(self::VALID), new \stdClass());
        $p = Project::create(['key' => 'ERP', 'name' => 'ERP']);
        $d = Department::create(['key' => 'engineering', 'name' => 'Engineering']);
        foreach (['BE-001', 'BE-002'] as $c) {
            $e = Employee::create(['employee_id' => $c, 'name' => $c, 'role' => 'Dev', 'department_id' => $d->id, 'status' => 'active']);
            ProjectMember::create(['project_id' => $p->id, 'employee_id' => $e->id]);
        }
        $this->as('ceo');
        $id = $this->postJson("/api/v1/projects/{$p->id}/meetings", ['title' => 'T', 'goal' => 'G', 'participants' => ['BE-001', 'BE-002'], 'rounds' => 1])->json('data.id');
        $this->postJson("/api/v1/meetings/$id/start")->assertOk();
        $this->postJson("/api/v1/meetings/$id/advance")->assertOk();
        $this->postJson("/api/v1/meetings/$id/advance")->assertOk();
        $bad = $this->postJson("/api/v1/meetings/$id/advance")->assertOk();
        $this->assertSame('failed', $bad->json('data.message.status'));
        $this->assertSame('running', Meeting::find($id)->status);
        $this->assertNull($this->getJson("/api/v1/meetings/$id")->json('data.report'));
        $this->postJson("/api/v1/meetings/$id/retry")->assertOk();
        $this->assertSame('completed', Meeting::find($id)->status);
        $this->assertSame('pending_approval', $this->getJson("/api/v1/meetings/$id")->json('data.report.status'));
    }
}
