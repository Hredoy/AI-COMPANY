<?php

namespace Tests\Feature;

use App\Models\AgentSession;
use App\Models\ApprovalRequest;
use App\Models\Department;
use App\Models\Employee;
use App\Models\Finding;
use App\Models\Project;
use App\Models\ProjectRepository;
use App\Models\PullRequest;
use App\Models\Task;
use App\Models\User;
use App\Services\GitHub\FakeGitHubClient;
use App\Services\GitHub\GitHubClient;
use App\Services\GitHub\GitHubError;
use App\Services\GitHub\NullGitHubClient;
use App\Services\GitHub\PullRequestRefused;
use App\Services\GitHub\PullRequestService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class PullRequestMergeTest extends TestCase
{
    use RefreshDatabase;

    private FakeGitHubClient $gh;

    protected function setUp(): void
    {
        parent::setUp();
        $this->gh = new FakeGitHubClient;
        $this->app->instance(GitHubClient::class, $this->gh);
    }

    private function as(string $role): User
    {
        $u = User::factory()->create(['role' => $role]);
        $this->actingAs($u, 'sanctum');

        return $u;
    }

    private function pr(bool $protected = true): PullRequest
    {
        $p = Project::firstOrCreate(['key' => 'ERP'], ['name' => 'ERP']);
        $r = ProjectRepository::firstOrCreate(['project_id' => $p->id, 'full_name' => 'acme/erp'], ['provider' => 'github', 'protected_branches' => $protected ? ['main'] : ['release'], 'default_branch' => 'main']);
        $t = Task::create(['project_id' => $p->id, 'origin' => 'api', 'title' => 'Fix login', 'description' => 'd', 'task_class' => 'coding', 'priority' => 3, 'status' => 'awaiting_approval', 'fingerprint' => sha1(uniqid())]);
        $d = Department::firstOrCreate(['key' => 'engineering'], ['name' => 'Engineering']);
        $e = Employee::firstOrCreate(['employee_id' => 'BE-001'], ['name' => 'x', 'role' => 'Dev', 'department_id' => $d->id, 'status' => 'active']);
        AgentSession::create(['employee_id' => $e->id, 'project_id' => $p->id, 'repository_id' => $r->id, 'task_id' => $t->id, 'task_ref' => 'T', 'idempotency_key' => uniqid(), 'worktree_path' => 'w', 'branch' => 'feature/fix-login', 'status' => 'completed']);
        $this->as('manager');
        $id = $this->postJson("/api/v1/tasks/{$t->id}/pull-requests")->assertCreated()->json('data.id');

        return PullRequest::findOrFail($id);
    }

    private function merges(): array
    {
        return array_values(array_filter($this->gh->calls, fn ($c) => $c[0] === 'mergePullRequest'));
    }

    private function critical(PullRequest $pr): void
    {
        Finding::create(['task_id' => $pr->task_id, 'stage' => 'security', 'severity' => 'critical', 'title' => 'SQL injection', 'detail' => '', 'status' => 'open', 'source' => 'human']);
    }

    public function test_unprotected_direct_merge_by_manager(): void
    {
        $pr = $this->pr(false);
        $u = User::where('role', 'manager')->latest('created_at')->first();
        $this->postJson("/api/v1/pull-requests/{$pr->id}/merge")->assertOk()->assertJsonPath('data.status', 'merged');
        $this->assertSame([['mergePullRequest', 'acme/erp', 1, 'fakesha1']], $this->merges());
        $pr->refresh();
        $this->assertSame('merged', $pr->status);
        $this->assertNotNull($pr->merged_by);
        $this->assertNull($pr->merge_approval_id);
        $this->assertDatabaseHas('audit_logs', ['action' => 'pr.merge', 'subject_id' => $pr->id, 'outcome' => 'allowed']);
        $this->assertSame(0, ApprovalRequest::count());
        $this->postJson("/api/v1/pull-requests/{$pr->id}/merge")->assertStatus(409)->assertJsonPath('error.code', 'invalid_state');
        $this->assertCount(1, $this->merges());
    }

    public function test_protected_request_needs_approval_and_is_idempotent(): void
    {
        $pr = $this->pr();
        $r = $this->postJson("/api/v1/pull-requests/{$pr->id}/merge")->assertStatus(202)
            ->assertJsonPath('error.code', 'approval_required')
            ->assertJsonPath('data.approval.type', 'pr_merge')
            ->assertJsonPath('data.approval.status', 'pending')
            ->assertJsonPath('data.approval.payload.pr_id', $pr->id)
            ->assertJsonPath('data.approval.payload.head_sha', 'fakesha1')
            ->assertJsonPath('data.approval.payload.base', 'main')
            ->assertJsonPath('data.approval.payload.number', 1);
        $a = ApprovalRequest::findOrFail($r->json('data.approval.id'));
        $this->assertSame("pr-merge:{$pr->id}:fakesha1", $a->idempotency_key);
        $this->assertSame([], $this->merges());
        $this->assertSame('open', $pr->fresh()->status);
        $this->assertDatabaseHas('audit_logs', ['action' => 'pr.merge.request']);
        $again = $this->postJson("/api/v1/pull-requests/{$pr->id}/merge")->assertStatus(202)->json('data.approval.id');
        $this->assertSame($a->id, $again);
        $this->assertSame(1, ApprovalRequest::count());
    }

    public function test_manager_cannot_approve(): void
    {
        $pr = $this->pr();
        $id = $this->postJson("/api/v1/pull-requests/{$pr->id}/merge")->json('data.approval.id');
        $this->postJson("/api/v1/approvals/$id/approve")->assertForbidden();
        $this->assertSame([], $this->merges());
        $this->assertSame('pending', ApprovalRequest::find($id)->status);
    }

    public function test_ceo_approve_merges_once_with_approved_sha(): void
    {
        $pr = $this->pr();
        $id = $this->postJson("/api/v1/pull-requests/{$pr->id}/merge")->json('data.approval.id');
        $ceo = $this->as('ceo');
        $this->postJson("/api/v1/approvals/$id/approve")->assertOk()
            ->assertJsonPath('data.status', 'approved')->assertJsonPath('pull_request.status', 'merged');
        $this->postJson("/api/v1/approvals/$id/approve")->assertStatus(409)->assertJsonPath('error.code', 'not_pending');
        $this->assertSame([['mergePullRequest', 'acme/erp', 1, 'fakesha1']], $this->merges());
        $pr->refresh();
        $this->assertSame('merged', $pr->status);
        $this->assertSame($ceo->id, $pr->merged_by);
        $this->assertSame($id, $pr->merge_approval_id);
        $this->assertDatabaseHas('audit_logs', ['action' => 'approval.approve', 'subject_id' => $id]);
        $this->assertSame(1, DB::table('audit_logs')->where('action', 'approval.approve')->where('subject_id', $id)->count());
        // A retried merge request after the merge is refused, not re-executed.
        $this->as('manager');
        $this->postJson("/api/v1/pull-requests/{$pr->id}/merge")->assertStatus(409)->assertJsonPath('error.code', 'invalid_state');
        $this->assertCount(1, $this->merges());
    }

    public function test_sha_change_before_approval_refuses_and_voids(): void
    {
        $pr = $this->pr();
        $id = $this->postJson("/api/v1/pull-requests/{$pr->id}/merge")->json('data.approval.id');
        $this->gh->headSha = 'pushedsha2';
        $this->as('ceo');
        $this->postJson("/api/v1/approvals/$id/approve")->assertStatus(409)->assertJsonPath('error.code', 'head_changed');
        $this->assertSame([], $this->merges());
        $a = ApprovalRequest::find($id);
        $this->assertSame('rejected', $a->status);
        $this->assertSame('head_changed', $a->payload['void_reason']);
        $pr->refresh();
        $this->assertSame('open', $pr->status);
        $this->assertNotNull($pr->merge_error);
        $this->assertDatabaseHas('audit_logs', ['action' => 'pr.merge_approval.void', 'subject_id' => $id]);
        // The new code needs a new approval.
        $this->as('manager');
        $new = $this->postJson("/api/v1/pull-requests/{$pr->id}/merge")->assertStatus(202)->assertJsonPath('data.approval.payload.head_sha', 'pushedsha2')->json('data.approval.id');
        $this->assertNotSame($id, $new);
    }

    public function test_new_sha_on_rerequest_voids_old_pending_approval(): void
    {
        $pr = $this->pr();
        $old = $this->postJson("/api/v1/pull-requests/{$pr->id}/merge")->json('data.approval.id');
        $this->gh->headSha = 'pushedsha2';
        $new = $this->postJson("/api/v1/pull-requests/{$pr->id}/merge")->assertStatus(202)->json('data.approval.id');
        $this->assertNotSame($old, $new);
        $this->assertSame('rejected', ApprovalRequest::find($old)->status);
        $this->assertSame('pending', ApprovalRequest::find($new)->status);
        $this->assertSame('pushedsha2', $pr->fresh()->head_sha);
        $this->as('ceo');
        $this->postJson("/api/v1/approvals/$old/approve")->assertStatus(409);
        $this->postJson("/api/v1/approvals/$new/approve")->assertOk()->assertJsonPath('pull_request.status', 'merged');
        $this->assertSame([['mergePullRequest', 'acme/erp', 1, 'pushedsha2']], $this->merges());
    }

    public function test_critical_finding_after_approval_request_blocks_protected(): void
    {
        $pr = $this->pr();
        $id = $this->postJson("/api/v1/pull-requests/{$pr->id}/merge")->json('data.approval.id');
        $this->critical($pr);
        $this->as('ceo');
        $this->postJson("/api/v1/approvals/$id/approve")->assertStatus(409)->assertJsonPath('error.code', 'release_blocked')
            ->assertJsonPath('error.details.findings.0.severity', 'critical');
        $this->assertSame([], $this->merges());
        $this->assertSame('open', $pr->fresh()->status);
    }

    public function test_critical_finding_blocks_unprotected(): void
    {
        $pr = $this->pr(false);
        $this->critical($pr);
        $this->postJson("/api/v1/pull-requests/{$pr->id}/merge")->assertStatus(409)->assertJsonPath('error.code', 'release_blocked');
        $this->assertSame([], $this->merges());
        $this->assertSame('open', $pr->fresh()->status);
    }

    public function test_github_error_returns_pr_to_open_with_redacted_error(): void
    {
        $pr = $this->pr(false);
        $this->gh->headSha = 'fakesha1';
        $fail = new class extends FakeGitHubClient
        {
            public function mergePullRequest(string $fullName, int $number, string $sha): array
            {
                $this->calls[] = ['mergePullRequest', $fullName, $number, $sha];
                throw new GitHubError('Merge conflict [redacted]', 409);
            }
        };
        $fail->calls = $this->gh->calls;
        $this->gh = $fail;
        $this->app->instance(GitHubClient::class, $fail);
        $r = $this->postJson("/api/v1/pull-requests/{$pr->id}/merge")->assertStatus(502)->assertJsonPath('error.code', 'github_error');
        $this->assertStringNotContainsString('ghp_', $r->getContent());
        $pr->refresh();
        $this->assertSame('open', $pr->status);
        $this->assertSame('Merge conflict [redacted]', $pr->merge_error);
        $this->assertCount(1, $this->merges());
    }

    public function test_null_client_is_503_and_nothing_merged(): void
    {
        $pr = $this->pr(false);
        $this->app->instance(GitHubClient::class, new NullGitHubClient);
        $this->postJson("/api/v1/pull-requests/{$pr->id}/merge")->assertStatus(503)->assertJsonPath('error.code', 'github_unavailable');
        $this->assertSame('open', $pr->fresh()->status);
        $this->assertDatabaseMissing('audit_logs', ['action' => 'pr.merge', 'outcome' => 'allowed']);
    }

    public function test_direct_service_call_on_protected_without_approval_is_refused(): void
    {
        $pr = $this->pr();
        $svc = app(PullRequestService::class);
        $manager = User::factory()->create(['role' => 'manager']);
        try {
            $svc->executeMerge($pr, $manager, null);
            $this->fail('expected refusal');
        } catch (PullRequestRefused $e) {
            $this->assertSame('approval_required', $e->errorCode);
            $this->assertSame(403, $e->httpStatus);
        }
        // A pending (undecided) approval or one for a different sha is not enough either.
        $id = $this->postJson("/api/v1/pull-requests/{$pr->id}/merge")->json('data.approval.id');
        $a = ApprovalRequest::find($id);
        $forged = ApprovalRequest::create(['type' => 'pr_merge', 'status' => 'approved', 'payload' => ['pr_id' => $pr->id, 'head_sha' => 'othersha'], 'idempotency_key' => 'x']);
        $otherPr = ApprovalRequest::create(['type' => 'pr_merge', 'status' => 'approved', 'payload' => ['pr_id' => 'not-this-pr', 'head_sha' => 'fakesha1'], 'idempotency_key' => 'y']);
        foreach ([$a, $forged, $otherPr] as $bad) {
            try {
                $svc->executeMerge($pr, $manager, $bad);
                $this->fail('bad approval accepted');
            } catch (PullRequestRefused $e) {
                $this->assertSame('approval_required', $e->errorCode);
            }
        }
        $this->assertSame([], $this->merges());
        $this->assertSame('open', $pr->fresh()->status);
        $this->assertDatabaseHas('audit_logs', ['action' => 'pr.merge', 'outcome' => 'denied']);
    }

    public function test_reject_keeps_pr_open(): void
    {
        $pr = $this->pr();
        $id = $this->postJson("/api/v1/pull-requests/{$pr->id}/merge")->json('data.approval.id');
        $this->as('ceo');
        $this->postJson("/api/v1/approvals/$id/reject")->assertOk()->assertJsonPath('data.status', 'rejected');
        $this->postJson("/api/v1/approvals/$id/reject")->assertStatus(409)->assertJsonPath('error.code', 'not_pending');
        $this->postJson("/api/v1/approvals/$id/approve")->assertStatus(409);
        $this->assertSame('open', $pr->fresh()->status);
        $this->assertSame([], $this->merges());
        $this->assertDatabaseHas('audit_logs', ['action' => 'approval.reject', 'subject_id' => $id]);
    }

    public function test_merge_auto_rejects_other_pending_approvals(): void
    {
        $pr = $this->pr();
        $id = $this->postJson("/api/v1/pull-requests/{$pr->id}/merge")->json('data.approval.id');
        $stray = ApprovalRequest::create(['type' => 'pr_merge', 'status' => 'pending', 'payload' => ['pr_id' => $pr->id, 'head_sha' => 'fakesha1']]);
        $this->as('ceo');
        $this->postJson("/api/v1/approvals/$id/approve")->assertOk();
        $this->assertSame('rejected', $stray->fresh()->status);
    }

    public function test_approval_on_closed_pr_cannot_be_approved(): void
    {
        $pr = $this->pr();
        $id = $this->postJson("/api/v1/pull-requests/{$pr->id}/merge")->json('data.approval.id');
        PullRequest::whereKey($pr->id)->update(['status' => 'closed']);
        $this->as('ceo');
        $this->postJson("/api/v1/approvals/$id/approve")->assertStatus(409)->assertJsonPath('error.code', 'invalid_state');
        $this->assertSame('rejected', ApprovalRequest::find($id)->status);
        $this->assertSame([], $this->merges());
    }

    public function test_hire_approval_is_audited(): void
    {
        $d = Department::firstOrCreate(['key' => 'engineering'], ['name' => 'Engineering']);
        $e = Employee::create(['employee_id' => 'SEO-001', 'name' => 'y', 'role' => 'SEO', 'department_id' => $d->id, 'status' => 'pending']);
        $a = ApprovalRequest::create(['type' => 'hire', 'status' => 'pending', 'subject_id' => $e->id, 'payload' => ['employee_id' => 'SEO-001']]);
        $this->as('ceo');
        $this->postJson("/api/v1/approvals/{$a->id}/approve")->assertOk();
        $this->assertDatabaseHas('audit_logs', ['action' => 'approval.approve', 'subject_id' => $a->id, 'outcome' => 'allowed']);
        $this->assertSame('hire', json_decode((string) DB::table('audit_logs')->where('action', 'approval.approve')->where('subject_id', $a->id)->value('meta'), true)['type']);
    }
}
