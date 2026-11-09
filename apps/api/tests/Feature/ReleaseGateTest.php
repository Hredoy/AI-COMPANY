<?php

namespace Tests\Feature;

use App\Models\Finding;
use App\Models\Project;
use App\Models\Task;
use App\Models\User;
use App\Services\FindingService;
use App\Services\ReleaseBlocked;
use App\Services\TaskActor;
use App\Services\TaskService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class ReleaseGateTest extends TestCase
{
    use RefreshDatabase;

    private function task(string $status): Task
    {
        $p = Project::firstOrCreate(['key' => 'ERP'], ['name' => 'ERP']);

        return Task::create(['project_id' => $p->id, 'origin' => 'api', 'title' => 'T', 'task_class' => 'coding', 'priority' => 3, 'status' => $status, 'fingerprint' => sha1(uniqid())]);
    }

    private function finding(Task $t, string $severity, string $title = 'Bug', string $stage = 'qa'): ?Finding
    {
        return app(FindingService::class)->add($t, ['stage' => $stage, 'severity' => $severity, 'title' => $title, 'detail' => 'd'], 'human', null);
    }

    private function move(Task $t, string $to, string $role = 'manager')
    {
        return app(TaskService::class)->move($t, $to, TaskActor::user($role, (string) \Illuminate\Support\Str::uuid()));
    }

    private function blocked(Task $t, string $to, string $role = 'manager'): void
    {
        try {
            $this->move($t, $to, $role);
            $this->fail('expected ReleaseBlocked');
        } catch (ReleaseBlocked $e) {
            $this->assertNotEmpty($e->findings);
        }
        $this->assertSame($t->status, $t->fresh()->status);
    }

    public function test_open_critical_blocks_qa_to_security_review(): void
    {
        $t = $this->task('qa');
        $this->finding($t, 'critical');
        $this->blocked($t, 'security_review');
    }

    public function test_open_high_blocks_security_review_to_awaiting_approval(): void
    {
        $t = $this->task('security_review');
        $this->finding($t, 'high', 'Bug', 'security');
        $this->blocked($t, 'awaiting_approval');
    }

    public function test_open_critical_blocks_done_even_for_ceo(): void
    {
        $t = $this->task('awaiting_approval');
        $this->finding($t, 'critical');
        $this->blocked($t, 'done', 'ceo');
    }

    public function test_medium_and_low_do_not_block(): void
    {
        $t = $this->task('qa');
        $this->finding($t, 'medium', 'a');
        $this->finding($t, 'low', 'b');
        $this->finding($t, 'info', 'c');
        $this->assertSame('security_review', $this->move($t, 'security_review')->status);
    }

    public function test_moving_to_running_or_cancelled_is_never_gated(): void
    {
        $a = $this->task('qa');
        $this->finding($a, 'critical');
        $this->assertSame('running', $this->move($a, 'running')->status);
        $b = $this->task('security_review');
        $this->finding($b, 'high');
        $this->assertSame('cancelled', $this->move($b, 'cancelled')->status);
    }

    public function test_mark_fixed_records_fixed_by(): void
    {
        $svc = app(FindingService::class);
        $mgr = User::factory()->create(['role' => 'manager']);
        $f = $this->finding($this->task('qa'), 'high');
        $fixed = $svc->markFixed($f, $mgr);
        $this->assertSame($mgr->id, $fixed->fixed_by);
        $this->assertSame($mgr->id, $fixed->toApi()['fixed_by']);
    }

    public function test_service_refuses_invalid_finding_transitions_without_controller_precheck(): void
    {
        $svc = app(FindingService::class);
        $mgr = User::factory()->create(['role' => 'manager']);
        $ceo = User::factory()->create(['role' => 'ceo']);
        $t = $this->task('qa');

        $fixed = $this->finding($t, 'high', 'a');
        $svc->markFixed($fixed, $mgr);
        // stale model instance (still says open) must not bypass the locked check
        $stale = Finding::find($fixed->id)->forceFill(['status' => 'open']);
        try {
            $svc->waive($stale, 'sneaky', $ceo);
            $this->fail('waive of a fixed finding must be refused');
        } catch (\App\Services\FindingStateConflict) {
        }
        $this->assertSame('fixed', Finding::find($fixed->id)->status);
        $this->assertNull(Finding::find($fixed->id)->waived_by);

        $waived = $this->finding($t, 'high', 'b');
        $svc->waive($waived, 'ok', $ceo);
        $this->assertSame('waived', $svc->waive(Finding::find($waived->id), 'again', $ceo)->status);
        try {
            $svc->markFixed(Finding::find($waived->id), $mgr);
            $this->fail('fix of a waived finding must be refused');
        } catch (\App\Services\FindingStateConflict) {
        }
        $this->assertSame('waived', Finding::find($waived->id)->status);

        $this->expectException(\App\Services\FindingStateConflict::class);
        $svc->markFixed(Finding::find($fixed->id), $mgr);
    }

    public function test_fixed_or_waived_findings_unblock(): void
    {
        $svc = app(FindingService::class);
        $staff = User::factory()->create(['role' => 'manager']);
        $ceo = User::factory()->create(['role' => 'ceo']);
        $t = $this->task('qa');
        $f1 = $this->finding($t, 'critical', 'one');
        $f2 = $this->finding($t, 'high', 'two');
        $svc->markFixed($f1, $staff);
        $this->assertCount(1, $svc->blocking($t));
        $svc->waive($f2, 'accepted risk', $ceo);
        $this->assertCount(0, $svc->blocking($t));
        $this->assertSame('security_review', $this->move($t, 'security_review')->status);
    }

    public function test_waive_requires_ceo_and_reason_and_is_audited(): void
    {
        $svc = app(FindingService::class);
        $mgr = User::factory()->create(['role' => 'manager']);
        $ceo = User::factory()->create(['role' => 'ceo']);
        $f = $this->finding($this->task('qa'), 'critical');
        try {
            $svc->waive($f, 'because', $mgr);
            $this->fail('manager waived');
        } catch (\InvalidArgumentException) {
        }
        foreach (['', '   ', str_repeat('x', 501)] as $bad) {
            try {
                $svc->waive($f, $bad, $ceo);
                $this->fail('bad reason accepted');
            } catch (\InvalidArgumentException) {
            }
        }
        $this->assertSame('open', $f->fresh()->status);
        $w = $svc->waive($f, 'accepted risk', $ceo);
        $this->assertSame('waived', $w->status);
        $this->assertSame($ceo->id, $w->waived_by);
        $this->assertSame('accepted risk', $w->waive_reason);
        $this->assertNotNull($w->waived_at);
        $row = DB::table('audit_logs')->where('action', 'finding.waive')->first();
        $this->assertNotNull($row);
        $this->assertSame($f->id, $row->subject_id);
        $this->assertSame($ceo->id, $row->actor_id);
        $this->assertSame('accepted risk', json_decode($row->meta, true)['reason']);
        $svc->waive($f, 'again', $ceo); // idempotent
        $this->assertSame('accepted risk', $f->fresh()->waive_reason);
        $this->assertSame(1, DB::table('audit_logs')->where('action', 'finding.waive')->count());
    }

    public function test_duplicate_open_finding_is_skipped(): void
    {
        $t = $this->task('qa');
        $this->assertNotNull($this->finding($t, 'high', 'SQL Injection'));
        $this->assertNull($this->finding($t, 'high', '  sql   injection '));
        $this->assertNotNull($this->finding($t, 'critical', 'SQL Injection'));
        $this->assertSame(2, Finding::where('task_id', $t->id)->count());
    }

    public function test_blocked_move_writes_no_task_event_and_leaves_status(): void
    {
        $t = $this->task('qa');
        $this->finding($t, 'critical');
        $before = DB::table('task_events')->where('task_id', $t->id)->count();
        $this->blocked($t, 'security_review');
        $this->assertSame($before, DB::table('task_events')->where('task_id', $t->id)->count());
        $this->assertSame('qa', $t->fresh()->status);
    }

    public function test_controller_renders_release_blocked_as_409(): void
    {
        $t = $this->task('qa');
        $f = $this->finding($t, 'critical', 'Leak');
        $r = \App\Http\Controllers\TaskController::conflict(new ReleaseBlocked('blocked', collect([$f])));
        $this->assertSame(409, $r->getStatusCode());
        $e = $r->getData(true)['error'];
        $this->assertSame('release_blocked', $e['code']);
        $this->assertSame($f->id, $e['details']['findings'][0]['id']);
    }
}
