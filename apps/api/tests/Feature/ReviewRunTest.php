<?php

namespace Tests\Feature;

use App\Models\Department;
use App\Models\Employee;
use App\Models\Finding;
use App\Models\Project;
use App\Models\ProjectMember;
use App\Models\ProjectRepository;
use App\Models\Task;
use App\Models\User;
use App\Services\Chat\EmployeeResponder;
use App\Services\Chat\Reply;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Redis;
use Tests\TestCase;

class ReviewRunTest extends TestCase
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

    private function emp(Project $p, string $code, string $dept = 'qa'): Employee
    {
        $d = Department::firstOrCreate(['key' => $dept], ['name' => $dept]);
        $e = Employee::create(['employee_id' => $code, 'name' => $code, 'role' => 'Dev', 'department_id' => $d->id, 'status' => 'active']);
        ProjectMember::create(['project_id' => $p->id, 'employee_id' => $e->id]);

        return $e;
    }

    private function project(): Project
    {
        return Project::firstOrCreate(['key' => 'ERP'], ['name' => 'ERP']);
    }

    private function task(string $status = 'qa'): Task
    {
        $p = $this->project();

        return Task::create(['project_id' => $p->id, 'origin' => 'api', 'title' => 'T', 'task_class' => 'coding', 'priority' => 3, 'status' => $status, 'fingerprint' => sha1(uniqid())]);
    }

    private function says(string $text, string $source = 'model', ?string $error = null): void
    {
        $this->app->instance(EmployeeResponder::class, new class($text, $source, $error) implements EmployeeResponder {
            public function __construct(private string $t, private string $s, private ?string $err)
            {
            }

            public function reply(Employee $e, string $system, array $messages, string $kind, array $ctx = []): Reply
            {
                return $this->err ? Reply::failed($this->err) : new Reply($this->t, $this->s, 0);
            }
        });
    }

    private function workSession(Task $t, Employee $e): void
    {
        $r = ProjectRepository::firstOrCreate(['project_id' => $t->project_id, 'full_name' => 'acme/erp'], ['provider' => 'github', 'protected_branches' => ['main']]);
        DB::table('agent_sessions')->insert([
            'id' => (string) \Illuminate\Support\Str::uuid(), 'employee_id' => $e->id, 'project_id' => $t->project_id, 'repository_id' => $r->id, 'task_id' => $t->id,
            'task_ref' => 'ERP-1', 'idempotency_key' => uniqid(), 'worktree_path' => 'x', 'branch' => 'feature/x', 'status' => 'completed', 'created_at' => now(), 'updated_at' => now(),
        ]);
    }

    public function test_reviewer_is_never_the_assignee_or_a_prior_session_worker(): void
    {
        $t = $this->task();
        $assignee = $this->emp($this->project(), 'QA-001');
        $worker = $this->emp($this->project(), 'QA-002');
        $this->emp($this->project(), 'QA-003');
        $t->update(['assignee_employee_id' => $assignee->id]);
        $this->workSession($t, $worker);
        $this->as('manager');
        $this->postJson("/api/v1/tasks/{$t->id}/review")->assertOk()->assertJsonPath('data.reviewer', 'QA-003');
    }

    public function test_no_reviewer_409(): void
    {
        $t = $this->task();
        $this->emp($this->project(), 'BE-001', 'engineering');
        $this->as('manager');
        $this->postJson("/api/v1/tasks/{$t->id}/review")->assertStatus(409)->assertJsonPath('error.code', 'no_reviewer');
    }

    public function test_scripted_review_stores_simulated_findings_with_reporter(): void
    {
        $t = $this->task('security_review');
        $this->emp($this->project(), 'QA-001');
        $this->as('ceo');
        $this->postJson("/api/v1/tasks/{$t->id}/review")->assertOk()->assertJsonPath('data.created', 2)->assertJsonPath('data.skipped', 0);
        $f = Finding::where('task_id', $t->id)->get();
        $this->assertCount(2, $f);
        $this->assertSame(['simulated'], $f->pluck('source')->unique()->values()->all());
        $this->assertSame(['QA-001'], $f->pluck('reported_by')->unique()->values()->all());
        $this->assertSame(['security'], $f->pluck('stage')->unique()->values()->all());
    }

    public function test_garbage_reply_stores_nothing_and_records_review_failed_event(): void
    {
        $t = $this->task();
        $this->emp($this->project(), 'QA-001');
        $this->says('Sure, everything looks great, no JSON here.');
        $this->as('manager');
        $this->postJson("/api/v1/tasks/{$t->id}/review")->assertOk()->assertJsonPath('data.created', 0);
        $this->assertSame(0, Finding::count());
        $this->assertSame(1, DB::table('task_events')->where('task_id', $t->id)->where('type', 'review_failed')->count());
    }

    public function test_failed_reply_stores_nothing(): void
    {
        $t = $this->task();
        $this->emp($this->project(), 'QA-001');
        $this->says('', 'model', 'runtime down');
        $this->as('manager');
        $this->postJson("/api/v1/tasks/{$t->id}/review")->assertOk()->assertJsonPath('data.created', 0);
        $this->assertSame(0, Finding::count());
        $this->assertSame(1, DB::table('task_events')->where('task_id', $t->id)->where('type', 'review_failed')->count());
    }

    public function test_rerun_dedupes_open_findings(): void
    {
        $t = $this->task();
        $this->emp($this->project(), 'QA-001');
        $this->as('manager');
        $this->postJson("/api/v1/tasks/{$t->id}/review")->assertOk()->assertJsonPath('data.created', 2);
        $this->postJson("/api/v1/tasks/{$t->id}/review")->assertOk()->assertJsonPath('data.created', 0)->assertJsonPath('data.skipped', 2);
        $this->assertSame(2, Finding::count());
    }

    public function test_review_requires_qa_or_security_stage_409(): void
    {
        $t = $this->task('running');
        $this->emp($this->project(), 'QA-001');
        $this->as('manager');
        $this->postJson("/api/v1/tasks/{$t->id}/review")->assertStatus(409)->assertJsonPath('error.code', 'invalid_transition');
    }

    public function test_viewer_cannot_run_review_403(): void
    {
        $t = $this->task();
        $this->emp($this->project(), 'QA-001');
        $this->as('viewer');
        $this->postJson("/api/v1/tasks/{$t->id}/review")->assertForbidden();
    }

    public function test_reply_cannot_choose_stage(): void
    {
        $t = $this->task('qa');
        $this->emp($this->project(), 'QA-001');
        $this->says(json_encode(['findings' => [['severity' => 'High', 'title' => 'Sneaky', 'detail' => 'd', 'stage' => 'security', 'source' => 'human', 'status' => 'waived']]]));
        $this->as('manager');
        $this->postJson("/api/v1/tasks/{$t->id}/review")->assertOk()->assertJsonPath('data.created', 1);
        $f = Finding::first();
        $this->assertSame(['qa', 'model', 'open', 'high'], [$f->stage, $f->source, $f->status, $f->severity]);
    }
}
