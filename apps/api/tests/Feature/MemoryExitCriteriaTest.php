<?php

namespace Tests\Feature;

use App\Models\AgentSession;
use App\Models\ApprovalRequest;
use App\Models\Department;
use App\Models\Employee;
use App\Models\ExecutionLog;
use App\Models\Meeting;
use App\Models\MemoryRecord;
use App\Models\Project;
use App\Models\ProjectMember;
use App\Models\ProjectRepository;
use App\Models\Task;
use App\Models\User;
use App\Services\Chat\EmployeeResponder;
use App\Services\Chat\Reply;
use App\Services\Memory\MemoryService;
use App\Services\Memory\OutcomeWriter;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request as HttpRequest;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Redis;
use Tests\TestCase;

/** Phase 8 exit criteria 1-5 walked end to end through the real endpoints (scripted responder, temp vault). */
class MemoryExitCriteriaTest extends TestCase
{
    use RefreshDatabase;

    private string $stream;

    private string $root;

    private Project $a;

    private Project $b;

    private ProjectRepository $repoA;

    private ProjectRepository $repoB;

    protected function setUp(): void
    {
        parent::setUp();
        $this->stream = 'aico:events:test:'.bin2hex(random_bytes(4));
        $this->root = sys_get_temp_dir().DIRECTORY_SEPARATOR.'vault-exit-'.uniqid();
        config(['office.stream' => $this->stream, 'agents.internal_key' => 'test-key', 'chat.responder' => 'scripted',
            'agents.worker_manager_url' => 'http://worker.test', 'memory.vault_path' => $this->root, 'memory.sync_ttl_seconds' => 0]);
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

    private function emp(string $code, Project $p): Employee
    {
        $d = Department::firstOrCreate(['key' => 'engineering'], ['name' => 'Engineering']);
        $e = Employee::firstOrCreate(['employee_id' => $code], ['name' => "Name $code", 'role' => 'Developer', 'department_id' => $d->id, 'status' => 'active']);
        ProjectMember::firstOrCreate(['project_id' => $p->id, 'employee_id' => $e->id]);

        return $e;
    }

    private function world(): void
    {
        $this->a = Project::create(['key' => 'ERP', 'name' => 'ERP']);
        $this->b = Project::create(['key' => 'HRM', 'name' => 'HRM']);
        $this->repoA = ProjectRepository::create(['project_id' => $this->a->id, 'full_name' => 'acme/erp', 'provider' => 'github', 'protected_branches' => ['main'], 'local_path' => 'E:/repos/erp']);
        $this->repoB = ProjectRepository::create(['project_id' => $this->b->id, 'full_name' => 'acme/hrm', 'provider' => 'github', 'protected_branches' => ['main'], 'local_path' => 'E:/repos/hrm']);
        foreach (['BE-001', 'BE-002', 'BE-003'] as $c) {
            $this->emp($c, $this->a);
        }
        $this->emp('FE-001', $this->b);
        $this->actingAs(User::factory()->create(['role' => 'ceo']), 'sanctum');
    }

    private function task(Project $p, string $code, string $title): string
    {
        $id = $this->postJson("/api/v1/projects/{$p->id}/tasks", ['title' => $title, 'description' => 'quokka work', 'task_class' => 'coding'])->assertCreated()->json('data.id');
        $this->postJson("/api/v1/tasks/$id/assign", ['employee_id' => $code])->assertOk();

        return $id;
    }

    /** Runs a session for $taskId through the real internal endpoints; logs first, then completes it. */
    private function finishSession(string $taskId, ProjectRepository $r, string $code, array $logs, string $key): string
    {
        $sid = $this->postJson('/api/v1/internal/sessions', [
            'employee_id' => $code, 'repository_id' => $r->id, 'task_ref' => 'T', 'idempotency_key' => $key, 'worktree_path' => 'E:/w/'.$key, 'branch' => 'feature/'.$key, 'task_id' => $taskId,
        ], $this->h())->assertCreated()->json('data.id');
        $this->postJson("/api/v1/internal/sessions/$sid/transition", ['to' => 'running'], $this->h())->assertOk();
        foreach ($logs as $i => $m) {
            ExecutionLog::create(['session_id' => $sid, 'seq' => $i + 1, 'level' => 'info', 'message' => $m]);
        }
        $this->postJson("/api/v1/internal/sessions/$sid/transition", ['to' => 'completed'], $this->h())->assertOk();

        return $sid;
    }

    private function approvedMeetingReport(): string
    {
        $report = json_encode(['summary' => 'Quokka plan.', 'decisions' => ['Quokka decision: use sessions'], 'action_items' => [], 'lessons' => []]);
        $this->app->instance(EmployeeResponder::class, new class($report) implements EmployeeResponder
        {
            public function __construct(private string $text) {}

            public function reply(Employee $e, string $system, array $messages, string $kind, array $ctx = []): Reply
            {
                return $kind === 'report' ? new Reply($this->text, 'model', 1) : new Reply("Point from {$e->employee_id}.", 'model', 0);
            }
        });
        $id = $this->postJson("/api/v1/projects/{$this->a->id}/meetings", ['title' => 'Quokka meeting', 'goal' => 'Decide', 'participants' => ['BE-001', 'BE-002', 'BE-003'], 'rounds' => 1])->assertCreated()->json('data.id');
        $this->postJson("/api/v1/meetings/$id/start")->assertOk();
        for ($i = 0; $i < 4; $i++) {
            $this->postJson("/api/v1/meetings/$id/advance")->assertOk();
        }
        $this->postJson("/api/v1/meetings/$id/report/approve")->assertOk();

        return $id;
    }

    /** Dispatches the task through the real endpoint and returns the prompt sent to the (faked) worker-manager. */
    private function promptFor(string $taskId, ProjectRepository $r): string
    {
        Http::fake(['worker.test/*' => Http::response(['job_id' => 'x', 'duplicate' => false], 202)]);
        $this->postJson("/api/v1/tasks/$taskId/dispatch", ['repository_id' => $r->id])->assertSuccessful();
        $recorded = Http::recorded(fn (HttpRequest $req) => isset($req['prompt']));
        $this->assertNotEmpty($recorded);

        return (string) $recorded->last()[0]['prompt'];
    }

    private function nn(MemoryRecord $m): string
    {
        return basename(str_replace('\\', '/', $m->path), '.md');
    }

    public function test_exit_criteria_end_to_end(): void
    {
        $this->world();

        // (a) finished task -> unreviewed outcome note, driven through the real transition endpoint
        $t1 = $this->task($this->a, 'BE-001', 'Quokka login');
        $sid = $this->finishSession($t1, $this->repoA, 'BE-001', [
            "```lesson\ntitle: Quokka project habit\nQuokka habit: seed first.\n```",
            "```lesson\ntitle: Quokka org rule\nscope: org\nQuokka rule: always use UTC.\n```",
        ], 'k1');
        $outcome = MemoryRecord::where('dedupe_key', "outcome:$sid:finished")->firstOrFail();
        $this->assertSame(['outcome', 'unreviewed', 'project', 'ERP'], [$outcome->kind, $outcome->status, $outcome->scope, $outcome->scope_id]);
        $this->assertSame('in_review', Task::find($t1)->status);

        // (c) org lesson waits for the CEO; project lesson does not
        $projLesson = MemoryRecord::where('title', 'Quokka project habit')->firstOrFail();
        $orgLesson = MemoryRecord::where('title', 'Quokka org rule')->firstOrFail();
        $this->assertSame('unreviewed', $projLesson->status);
        $this->assertNull($projLesson->approval_request_id);
        $this->assertSame('proposed', $orgLesson->status);
        $req = ApprovalRequest::findOrFail($orgLesson->approval_request_id);
        $this->assertSame(['memory_note', 'pending'], [$req->type, $req->status]);

        // (b) approved meeting report -> approved decision note
        $this->approvedMeetingReport();
        $decision = MemoryRecord::where('kind', 'decision')->firstOrFail();
        $this->assertSame(['approved', 'project', 'ERP'], [$decision->status, $decision->scope, $decision->scope_id]);

        // (d) next task prompt, another employee in the same project, BEFORE org approval
        $t2 = $this->task($this->a, 'BE-002', 'Quokka follow-up');
        $p1 = $this->promptFor($t2, $this->repoA);
        $this->assertStringContainsString($this->nn($decision), $p1);
        $this->assertStringContainsString($this->nn($outcome), $p1);
        $this->assertStringContainsString($this->nn($projLesson), $p1);
        $this->assertStringNotContainsString($this->nn($orgLesson), $p1, 'proposed notes are never injected');

        // a note from another project (unreviewed) must never show up for project A
        $other = app(MemoryService::class)->capture(['kind' => 'outcome', 'title' => 'Quokka other project', 'body' => 'quokka hrm secret', 'scope' => 'project', 'project_id' => $this->b->id, 'created_by' => 'FE-001']);
        $this->assertNotNull($other);
        $this->assertStringNotContainsString($this->nn($other), $this->promptFor($this->task($this->a, 'BE-003', 'Quokka third'), $this->repoA));

        // approve the org lesson as CEO
        $this->postJson("/api/v1/approvals/{$req->id}/approve")->assertSuccessful();
        $this->assertSame('approved', $orgLesson->fresh()->status);
        $this->assertSame('approved', $req->fresh()->status);
        $p2 = $this->promptFor($this->task($this->a, 'BE-001', 'Quokka fourth'), $this->repoA);
        $this->assertStringContainsString($this->nn($orgLesson), $p2);

        // (e) employee in a different project: none of project A's notes; the approved org-wide one is allowed
        $pb = $this->promptFor($this->task($this->b, 'FE-001', 'Quokka hrm task'), $this->repoB);
        foreach ([$decision, $outcome, $projLesson] as $n) {
            $this->assertStringNotContainsString($this->nn($n), $pb, 'project A notes leaked into project B');
        }
        $this->assertStringContainsString($this->nn($orgLesson), $pb);

        // (f) editing the vault file changes the next prompt; deleting it removes the note
        $abs = $this->root.'/'.$decision->path;
        $text = file_get_contents($abs);
        file_put_contents($abs, preg_replace('/\A(---\r?\n.*?\r?\n---\r?\n)/s', '${1}PANGOLINMARK ', $text, 1));
        $this->assertStringContainsString('PANGOLINMARK', $this->promptFor($this->task($this->a, 'BE-002', 'Quokka fifth'), $this->repoA));
        unlink($abs);
        $p3 = $this->promptFor($this->task($this->a, 'BE-002', 'Quokka sixth'), $this->repoA);
        $this->assertStringNotContainsString($this->nn($decision), $p3);
        $this->assertStringNotContainsString('PANGOLINMARK', $p3);
        $this->assertNull(MemoryRecord::find($decision->id));
    }

    public function test_outcome_writer_twice_makes_one_note_and_no_duplicate_requests(): void
    {
        $this->world();
        $t = $this->task($this->a, 'BE-001', 'Quokka login');
        $sid = $this->finishSession($t, $this->repoA, 'BE-001', ["```lesson\ntitle: Quokka org rule\nscope: org\nBody.\n```"], 'k1');
        $task = Task::findOrFail($t);
        $session = AgentSession::findOrFail($sid);
        $w = app(OutcomeWriter::class);
        $w->finished($task, $session);
        $w->finished($task, $session);
        $this->assertSame(1, MemoryRecord::where('kind', 'outcome')->count());
        $this->assertSame(1, MemoryRecord::where('kind', 'lesson')->count());
        $this->assertSame(1, ApprovalRequest::where('type', 'memory_note')->count());
    }

    public function test_broken_vault_never_breaks_transition_or_report_approval(): void
    {
        $this->world();
        $file = sys_get_temp_dir().DIRECTORY_SEPARATOR.'vault-file-'.uniqid();
        file_put_contents($file, 'i am a file');
        config(['memory.vault_path' => $file]);
        $t = $this->task($this->a, 'BE-001', 'Quokka login');
        $this->finishSession($t, $this->repoA, 'BE-001', [], 'k1');
        $this->assertSame('in_review', Task::find($t)->status);
        $id = $this->approvedMeetingReport();
        $this->assertSame('approved', Meeting::find($id)->report->status);
        $this->assertSame(0, MemoryRecord::count());
        $this->assertGreaterThan(0, DB::table('audit_logs')->where('action', 'memory.capture.failed')->where('outcome', 'denied')->count());
        @unlink($file);
    }
}
