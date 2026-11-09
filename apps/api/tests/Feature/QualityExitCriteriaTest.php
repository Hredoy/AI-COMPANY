<?php

namespace Tests\Feature;

use App\Models\Department;
use App\Models\Employee;
use App\Models\Finding;
use App\Models\Project;
use App\Models\ProjectMember;
use App\Models\Task;
use App\Models\User;
use App\Services\ReleaseBlocked;
use App\Services\TaskActor;
use App\Services\TaskService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Redis;
use Tests\TestCase;

/** Phase 9 exit criteria 1-4, walked through the HTTP API with the scripted responder. */
class QualityExitCriteriaTest extends TestCase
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

    private function as(string $role): User
    {
        $u = User::factory()->create(['role' => $role]);
        $this->actingAs($u, 'sanctum');

        return $u;
    }

    private function qaEmployee(Project $p, string $code): Employee
    {
        $d = Department::firstOrCreate(['key' => 'qa'], ['name' => 'qa']);
        $e = Employee::create(['employee_id' => $code, 'name' => $code, 'role' => 'QA', 'department_id' => $d->id, 'status' => 'active']);
        ProjectMember::create(['project_id' => $p->id, 'employee_id' => $e->id]);

        return $e;
    }

    public function test_task_walks_through_quality_gates_to_done(): void
    {
        $p = Project::create(['key' => 'ERP', 'name' => 'ERP']);
        $assignee = $this->qaEmployee($p, 'QA-001');
        $this->qaEmployee($p, 'QA-002');
        $t = Task::create(['project_id' => $p->id, 'origin' => 'api', 'title' => 'T', 'task_class' => 'coding', 'priority' => 3, 'status' => 'in_review', 'assignee_employee_id' => $assignee->id, 'fingerprint' => sha1(uniqid())]);
        $base = "/api/v1/tasks/{$t->id}";

        // Criterion 1: right actors move the task through the stages.
        $manager = $this->as('manager');
        $this->postJson("$base/advance")->assertOk()->assertJsonPath('data.status', 'qa');

        // Criterion 3: scripted review, reviewer is never the assignee, findings are labelled simulated.
        $this->postJson("$base/review")->assertOk()
            ->assertJsonPath('data.reviewer', 'QA-002')->assertJsonPath('data.status', 'ok')->assertJsonPath('data.created', 2);
        $simulated = Finding::where('task_id', $t->id)->get();
        $this->assertSame(['simulated'], $simulated->pluck('source')->unique()->values()->all());
        $this->assertSame(['QA-002'], $simulated->pluck('reported_by')->unique()->values()->all());
        $this->assertNotContains('QA-001', $simulated->pluck('reported_by')->all());

        // Criterion 2: a critical finding blocks advance with a 409 listing it.
        $crit = $this->postJson("$base/findings", ['stage' => 'qa', 'severity' => 'critical', 'title' => 'Data loss on save', 'detail' => 'x'])->assertCreated()->json('data.id');
        $this->postJson("$base/advance")->assertStatus(409)
            ->assertJsonPath('error.code', 'release_blocked')->assertJsonPath('error.details.findings.0.id', $crit);
        $this->assertSame('qa', $t->fresh()->status);

        // Criterion 4: a manager cannot waive; a viewer is refused at every write.
        $this->postJson("/api/v1/findings/$crit/waive", ['reason' => 'nope'])->assertForbidden();
        $this->as('viewer');
        $this->postJson("$base/findings", ['stage' => 'qa', 'severity' => 'low', 'title' => 'x'])->assertForbidden();
        $this->postJson("$base/review")->assertForbidden();
        $this->postJson("$base/advance")->assertForbidden();
        $this->postJson("$base/approve")->assertForbidden();
        $this->postJson("/api/v1/findings/$crit/fix")->assertForbidden();
        $this->postJson("/api/v1/findings/$crit/waive", ['reason' => 'nope'])->assertForbidden();
        $this->assertSame('open', Finding::find($crit)->status);

        // The CEO waives with a reason; the waive is audited with it.
        $ceo = $this->as('ceo');
        $this->postJson("/api/v1/findings/$crit/waive", ['reason' => 'accepted risk for pilot'])->assertOk()->assertJsonPath('data.status', 'waived');
        $audit = DB::table('audit_logs')->where('action', 'finding.waive')->first();
        $this->assertNotNull($audit);
        $this->assertStringContainsString('accepted risk for pilot', json_encode($audit));

        $this->as('manager');
        $this->postJson("$base/advance")->assertOk()->assertJsonPath('data.status', 'security_review');
        $this->postJson("$base/advance")->assertOk()->assertJsonPath('data.status', 'awaiting_approval');

        // A late high finding blocks approval, also through a direct service call by the CEO.
        $high = $this->postJson("$base/findings", ['stage' => 'security', 'severity' => 'high', 'title' => 'Token logged', 'detail' => 'x'])->assertCreated()->json('data.id');
        $this->as('ceo');
        $this->postJson("$base/approve")->assertStatus(409)
            ->assertJsonPath('error.code', 'release_blocked')->assertJsonPath('error.details.findings.0.id', $high);
        try {
            app(TaskService::class)->move($t->fresh(), 'done', TaskActor::user('ceo', $ceo->id));
            $this->fail('Direct move to done must be blocked by the gate.');
        } catch (ReleaseBlocked) {
            $this->assertSame('awaiting_approval', $t->fresh()->status);
        }

        // Fixed, then the CEO approves.
        $this->postJson("/api/v1/findings/$high/fix")->assertOk()->assertJsonPath('data.status', 'fixed');
        $this->postJson("$base/approve")->assertOk()->assertJsonPath('data.status', 'done');
        $this->assertSame('done', $t->fresh()->status);

        $this->assertSame(1, DB::table('audit_logs')->where('action', 'task.approve')->count());
        $this->assertSame(3, DB::table('audit_logs')->where('action', 'task.advance')->count());
        $this->assertSame(1, DB::table('audit_logs')->where('action', 'finding.fix')->count());
    }
}
