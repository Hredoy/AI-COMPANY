<?php

namespace Tests\Feature;

use App\Models\ApprovalRequest;
use App\Models\Department;
use App\Models\Employee;
use App\Models\ExecutionLog;
use App\Models\MeetingReport;
use App\Models\MemoryRecord;
use App\Models\Project;
use App\Models\ProjectMember;
use App\Models\ProjectRepository;
use App\Models\Task;
use App\Models\User;
use App\Services\Chat\EmployeeResponder;
use App\Services\Chat\Reply;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Redis;
use Tests\TestCase;

class MemoryCaptureTest extends TestCase
{
    use RefreshDatabase;

    private string $stream;

    private string $root;

    protected function setUp(): void
    {
        parent::setUp();
        $this->stream = 'aico:events:test:'.bin2hex(random_bytes(4));
        $this->root = sys_get_temp_dir().DIRECTORY_SEPARATOR.'vault-cap-'.uniqid();
        config(['office.stream' => $this->stream, 'agents.internal_key' => 'test-key', 'chat.responder' => 'scripted',
            'memory.vault_path' => $this->root, 'memory.sync_ttl_seconds' => 0]);
    }

    protected function tearDown(): void
    {
        Redis::connection()->client()->executeRaw(['DEL', $this->stream]);
        $this->rm($this->root);
        parent::tearDown();
    }

    private function rm(string $d): void
    {
        if (is_file($d)) {
            @unlink($d);

            return;
        }
        if (! is_dir($d)) {
            return;
        }
        foreach (scandir($d) as $f) {
            if ($f !== '.' && $f !== '..') {
                $this->rm("$d/$f");
            }
        }
        @rmdir($d);
    }

    private function h(): array
    {
        return ['X-Internal-Key' => 'test-key'];
    }

    /** @return array{0: string, 1: string} task id, session id */
    private function started(string $key = 'k1'): array
    {
        $p = Project::firstOrCreate(['key' => 'ERP'], ['name' => 'ERP']);
        $r = ProjectRepository::firstOrCreate(['project_id' => $p->id, 'full_name' => 'acme/erp'], ['provider' => 'github', 'protected_branches' => ['main'], 'local_path' => 'E:/repos/erp']);
        $d = Department::firstOrCreate(['key' => 'engineering'], ['name' => 'Engineering']);
        $e = Employee::firstOrCreate(['employee_id' => 'BE-001'], ['name' => 'x', 'role' => 'Dev', 'department_id' => $d->id, 'status' => 'active']);
        ProjectMember::firstOrCreate(['project_id' => $p->id, 'employee_id' => $e->id]);
        $this->actingAs(User::factory()->create(['role' => 'ceo']), 'sanctum');
        $task = $this->postJson("/api/v1/projects/{$p->id}/tasks", ['title' => 'Add login', 'task_class' => 'coding'])->json('data.id');
        $this->postJson("/api/v1/tasks/$task/assign", ['employee_id' => 'BE-001'])->assertOk();
        $sid = $this->postJson('/api/v1/internal/sessions', [
            'employee_id' => 'BE-001', 'repository_id' => $r->id, 'task_ref' => 'T', 'idempotency_key' => $key, 'worktree_path' => 'E:/w/1', 'branch' => 'feature/x', 'task_id' => $task,
        ], $this->h())->assertCreated()->json('data.id');
        $this->postJson("/api/v1/internal/sessions/$sid/transition", ['to' => 'running'], $this->h())->assertOk();

        return [$task, $sid];
    }

    private function go(string $sid, string $to, array $extra = [])
    {
        return $this->postJson("/api/v1/internal/sessions/$sid/transition", ['to' => $to] + $extra, $this->h());
    }

    private function log(string $sid, int $seq, string $msg): void
    {
        ExecutionLog::create(['session_id' => $sid, 'seq' => $seq, 'level' => 'info', 'message' => $msg]);
    }

    public function test_session_completed_creates_unreviewed_outcome_note(): void
    {
        [$task, $sid] = $this->started();
        $this->go($sid, 'completed')->assertOk();
        $n = MemoryRecord::where('dedupe_key', "outcome:$sid:finished")->first();
        $this->assertNotNull($n);
        $this->assertSame('outcome', $n->kind);
        $this->assertSame('unreviewed', $n->status);
        $this->assertSame('project', $n->scope);
        $this->assertSame('ERP', $n->scope_id);
        $this->assertSame('BE-001', $n->created_by);
        $this->assertContains("task:$task", $n->source_refs);
        $this->assertContains("session:$sid", $n->source_refs);
        $this->assertStringContainsString('Add login', $n->body);
        $this->assertStringContainsString('Result: ready for review', $n->body);
    }

    public function test_session_failed_creates_outcome_with_reason(): void
    {
        [$task, $sid] = $this->started();
        for ($i = 1; $i <= 7; $i++) {
            $this->log($sid, $i, "line $i");
        }
        $this->log($sid, 8, 'token ghp_abcdefghijklmnopqrstuvwxyz0123456789 leaked');
        $this->go($sid, 'failed', ['reason' => 'tests broke'])->assertOk();
        $n = MemoryRecord::where('dedupe_key', "outcome:$sid:failed")->first();
        $this->assertNotNull($n);
        $this->assertStringContainsString('tests broke', $n->body);
        $this->assertStringContainsString('line 7', $n->body);
        $this->assertStringNotContainsString('line 3', $n->body, 'only the last 5 lines');
        $this->assertStringNotContainsString('ghp_abcdefghijklmnopqrstuvwxyz0123456789', $n->body);
        $this->assertSame('assigned', Task::find($task)->status);
    }

    public function test_replayed_transition_makes_one_note(): void
    {
        [, $sid] = $this->started();
        $this->go($sid, 'completed')->assertOk();
        $this->go($sid, 'completed');
        $this->assertSame(1, MemoryRecord::where('kind', 'outcome')->count());
    }

    public function test_lesson_block_in_logs_becomes_lesson_note(): void
    {
        [, $sid] = $this->started();
        $this->log($sid, 1, "```lesson\ntitle: Seed the db first\nRun the seeder before tests.\n```");
        $this->log($sid, 2, "```lesson\ntitle: Company wide rule\nscope: org\nAlways use UTC.\n```");
        $this->go($sid, 'completed')->assertOk();
        $proj = MemoryRecord::where('kind', 'lesson')->where('title', 'Seed the db first')->first();
        $this->assertSame('unreviewed', $proj->status);
        $this->assertSame('project', $proj->scope);
        $org = MemoryRecord::where('kind', 'lesson')->where('title', 'Company wide rule')->first();
        $this->assertSame('proposed', $org->status);
        $this->assertSame('org', $org->scope);
        $this->assertNotNull(ApprovalRequest::find($org->approval_request_id));
    }

    private function reportSays(string $text): void
    {
        $this->app->instance(EmployeeResponder::class, new class($text) implements EmployeeResponder {
            public function __construct(private string $text)
            {
            }

            public function reply(Employee $e, string $system, array $messages, string $kind, array $ctx = []): Reply
            {
                return $kind === 'report' ? new Reply($this->text, 'model', 1) : new Reply("Point from {$e->employee_id}.", 'model', 0);
            }
        });
    }

    private function meetingWithReport(array $report): string
    {
        $this->reportSays(json_encode($report));
        $p = Project::firstOrCreate(['key' => 'ERP'], ['name' => 'ERP']);
        $d = Department::firstOrCreate(['key' => 'engineering'], ['name' => 'Engineering']);
        foreach (['BE-001', 'BE-002', 'BE-003'] as $c) {
            $e = Employee::firstOrCreate(['employee_id' => $c], ['name' => "Name $c", 'role' => 'Developer', 'department_id' => $d->id, 'status' => 'active']);
            ProjectMember::firstOrCreate(['project_id' => $p->id, 'employee_id' => $e->id]);
        }
        $this->actingAs(User::factory()->create(['role' => 'ceo']), 'sanctum');
        $id = $this->postJson("/api/v1/projects/{$p->id}/meetings", ['title' => 'Login rewrite', 'goal' => 'Decide', 'participants' => ['BE-001', 'BE-002', 'BE-003'], 'rounds' => 1])->assertCreated()->json('data.id');
        $this->postJson("/api/v1/meetings/$id/start")->assertOk();
        for ($i = 0; $i < 4; $i++) {
            $this->postJson("/api/v1/meetings/$id/advance")->assertOk();
        }

        return $id;
    }

    private const REPORT = ['summary' => 'Rewrite login.', 'decisions' => ['Use sessions, not JWT', 'Drop remember-me'],
        'action_items' => [['title' => 'Rewrite login endpoint', 'task_class' => 'coding']],
        'lessons' => [['title' => 'Meetings need an owner', 'body' => 'Name an owner per action.', 'scope' => 'project'], ['title' => 'Org rule from meeting', 'body' => 'Write ADRs.', 'scope' => 'org'], ['bad' => 1]]];

    public function test_approved_report_creates_decision_notes_approved(): void
    {
        $id = $this->meetingWithReport(self::REPORT);
        $this->postJson("/api/v1/meetings/$id/report/approve")->assertOk();
        $d = MemoryRecord::where('kind', 'decision')->orderBy('dedupe_key')->get();
        $this->assertCount(2, $d);
        $this->assertSame("decision:$id:0", $d[0]->dedupe_key);
        $this->assertSame('approved', $d[0]->status);
        $this->assertSame('project', $d[0]->scope);
        $this->assertStringStartsWith('ceo', (string) $d[0]->created_by);
        $this->assertStringContainsString('Use sessions, not JWT', $d[0]->title.$d[0]->body);
    }

    public function test_approving_report_twice_makes_no_duplicates(): void
    {
        $id = $this->meetingWithReport(self::REPORT);
        $this->postJson("/api/v1/meetings/$id/report/approve")->assertOk();
        $notes = MemoryRecord::count();
        $reqs = ApprovalRequest::where('type', 'memory_note')->count();
        $this->postJson("/api/v1/meetings/$id/report/approve")->assertOk();
        $this->assertSame($notes, MemoryRecord::count());
        $this->assertSame($reqs, ApprovalRequest::where('type', 'memory_note')->count());
        $this->assertSame(1, Task::count());
    }

    public function test_report_lessons_captured_on_approval(): void
    {
        $id = $this->meetingWithReport(self::REPORT);
        $this->assertCount(2, MeetingReport::where('meeting_id', $id)->first()->lessons, 'invalid lesson entries are ignored');
        $this->postJson("/api/v1/meetings/$id/report/approve")->assertOk();
        $this->assertSame('unreviewed', MemoryRecord::where('dedupe_key', "lesson:$id:0")->value('status'));
        $this->assertSame('proposed', MemoryRecord::where('dedupe_key', "lesson:$id:1")->value('status'));
    }

    public function test_vault_failure_does_not_break_task_flow(): void
    {
        $broken = sys_get_temp_dir().DIRECTORY_SEPARATOR.'vault-file-'.uniqid();
        file_put_contents($broken, 'i am a file');
        config(['memory.vault_path' => $broken]);

        [$task, $sid] = $this->started();
        $this->go($sid, 'completed')->assertOk();
        $this->assertSame('in_review', Task::find($task)->status);

        $id = $this->meetingWithReport(self::REPORT);
        $this->postJson("/api/v1/meetings/$id/report/approve")->assertOk();
        $this->assertSame('approved', MeetingReport::where('meeting_id', $id)->value('status'));
        $this->assertSame(2, Task::count());
        $this->assertSame(0, MemoryRecord::count());
        @unlink($broken);
    }
}
