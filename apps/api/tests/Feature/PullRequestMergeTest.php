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
use App\Services\GitHub\HttpGitHubClient;
use App\Services\GitHub\NullGitHubClient;
use App\Services\GitHub\PullRequestRefused;
use App\Services\GitHub\PullRequestService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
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
        $r = ProjectRepository::firstOrCreate(['project_id' => $p->id, 'full_name' => 'acme/erp'], ['provider' => 'github', 'protected_branches' => ['main'], 'default_branch' => 'main']);
        $t = Task::create(['project_id' => $p->id, 'origin' => 'api', 'title' => 'Fix login', 'description' => 'd', 'task_class' => 'coding', 'priority' => 3, 'status' => 'awaiting_approval', 'fingerprint' => sha1(uniqid())]);
        $d = Department::firstOrCreate(['key' => 'engineering'], ['name' => 'Engineering']);
        $e = Employee::firstOrCreate(['employee_id' => 'BE-001'], ['name' => 'x', 'role' => 'Dev', 'department_id' => $d->id, 'status' => 'active']);
        AgentSession::create(['employee_id' => $e->id, 'project_id' => $p->id, 'repository_id' => $r->id, 'task_id' => $t->id, 'task_ref' => 'T', 'idempotency_key' => uniqid(), 'worktree_path' => 'w', 'branch' => 'feature/fix-login', 'status' => 'completed']);
        $this->as('manager');
        $id = $this->postJson("/api/v1/tasks/{$t->id}/pull-requests")->assertCreated()->json('data.id');
        if (! $protected) {
            // PRs open against the default branch, which is always protected; move the default so 'main' is not.
            $r->update(['default_branch' => 'release', 'protected_branches' => ['release']]);
        }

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
        $this->assertSame("pr-merge:{$pr->id}:0", $a->idempotency_key);
        $this->assertSame([], $this->merges());
        $this->assertSame('open', $pr->fresh()->status);
        $this->assertDatabaseHas('audit_logs', ['action' => 'pr.merge.request']);
        $again = $this->postJson("/api/v1/pull-requests/{$pr->id}/merge")->assertStatus(202)->json('data.approval.id');
        $this->assertSame($a->id, $again);
        $this->assertSame(1, ApprovalRequest::count());
    }

    public function test_pr_json_exposes_pending_approval(): void
    {
        $pr = $this->pr();
        $this->getJson("/api/v1/tasks/{$pr->task_id}/pull-requests")->assertOk()->assertJsonPath('data.0.pending_approval', null);
        $id = $this->postJson("/api/v1/pull-requests/{$pr->id}/merge")->assertStatus(202)->json('data.approval.id');
        $r = $this->getJson("/api/v1/tasks/{$pr->task_id}/pull-requests")->assertOk();
        $r->assertJsonPath('data.0.pending_approval.id', $id)->assertJsonPath('data.0.pending_approval.head_sha', 'fakesha1');
        $this->assertNotNull($r->json('data.0.pending_approval.requested_at'));
        $this->postJson("/api/v1/pull-requests/{$pr->id}/refresh")->assertOk()->assertJsonPath('data.pending_approval.id', $id);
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
        $token = 'ghp_abcdefghijklmnopqrstuvwxyz0123456789';
        Http::fake([
            'api.github.com/repos/acme/erp/pulls/1/merge' => Http::response(['message' => "Merge conflict for $token and configured-secret"], 409),
            'api.github.com/repos/acme/erp/pulls/1' => Http::response(['state' => 'open', 'merged' => false, 'html_url' => 'u', 'head' => ['sha' => 'fakesha1'], 'base' => ['ref' => 'main']]),
        ]);
        $this->app->instance(GitHubClient::class, new HttpGitHubClient('https://api.github.com', 'configured-secret'));
        $r = $this->postJson("/api/v1/pull-requests/{$pr->id}/merge")->assertStatus(502)->assertJsonPath('error.code', 'github_error');
        $this->assertStringNotContainsString('ghp_', $r->getContent());
        $this->assertStringNotContainsString('configured-secret', $r->getContent());
        $pr->refresh();
        $this->assertSame('open', $pr->status);
        $this->assertStringContainsString('Merge conflict', $pr->merge_error);
        $this->assertStringNotContainsString('ghp_', $pr->merge_error);
        $this->assertStringNotContainsString('configured-secret', $pr->merge_error);
        $this->assertStringNotContainsString('ghp_', (string) DB::table('audit_logs')->pluck('meta')->implode(' '));
        Http::assertSent(fn ($req) => str_ends_with($req->url(), '/pulls/1/merge') && $req['sha'] === 'fakesha1');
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
        $ceo = User::factory()->create(['role' => 'ceo']);
        $mk = fn (array $payload, ?string $decidedBy) => ApprovalRequest::create(['type' => 'pr_merge', 'status' => 'approved', 'decided_by' => $decidedBy, 'payload' => $payload, 'idempotency_key' => uniqid()]);
        $undecided = $mk(['pr_id' => $pr->id, 'head_sha' => 'fakesha1'], null);
        $byManager = $mk(['pr_id' => $pr->id, 'head_sha' => 'fakesha1'], $manager->id);
        $otherPr = $mk(['pr_id' => 'not-this-pr', 'head_sha' => 'fakesha1'], $ceo->id);
        foreach ([$a, $undecided, $byManager, $otherPr] as $bad) {
            try {
                $svc->executeMerge($pr, $manager, $bad);
                $this->fail('bad approval accepted');
            } catch (PullRequestRefused $e) {
                $this->assertSame('approval_required', $e->errorCode);
                $this->assertSame(403, $e->httpStatus);
            }
        }
        $stale = $mk(['pr_id' => $pr->id, 'head_sha' => 'othersha'], $ceo->id);
        try {
            $svc->executeMerge($pr, $manager, $stale);
            $this->fail('stale approval accepted');
        } catch (PullRequestRefused $e) {
            $this->assertSame('head_changed', $e->errorCode);
            $this->assertSame(409, $e->httpStatus);
        }
        $this->assertSame('rejected', $stale->fresh()->status);
        $this->assertSame('head_changed', $stale->fresh()->payload['void_reason']);
        $this->assertSame([], $this->merges());
        $this->assertSame('open', $pr->fresh()->status);
        $this->assertDatabaseHas('audit_logs', ['action' => 'pr.merge', 'outcome' => 'denied']);
    }

    public function test_failed_github_merge_voids_approval_and_needs_new_decision(): void
    {
        $pr = $this->pr();
        $id = $this->postJson("/api/v1/pull-requests/{$pr->id}/merge")->json('data.approval.id');
        $this->gh->failWith = new GitHubError('Server error', 500);
        $this->as('ceo');
        $this->postJson("/api/v1/approvals/$id/approve")->assertStatus(502)->assertJsonPath('error.code', 'github_error')
            ->assertJsonPath('data.id', $id);
        $a = ApprovalRequest::find($id);
        $this->assertSame('rejected', $a->status);
        $this->assertSame('github_error', $a->payload['void_reason']);
        $this->assertDatabaseHas('audit_logs', ['action' => 'approval.approve', 'subject_id' => $id]);
        $this->gh->failWith = null;
        $this->postJson("/api/v1/approvals/$id/approve")->assertStatus(409);
        $this->assertSame([], $this->merges());
        // Retry = a new request, a new pending approval for the same sha, a new CEO decision.
        $this->as('manager');
        $r = $this->postJson("/api/v1/pull-requests/{$pr->id}/merge")->assertStatus(202);
        $new = ApprovalRequest::find($r->json('data.approval.id'));
        $this->assertNotSame($id, $new->id);
        $this->assertSame("pr-merge:{$pr->id}:1", $new->idempotency_key);
        $this->assertSame([], $this->merges());
        $this->as('ceo');
        $this->postJson("/api/v1/approvals/{$new->id}/approve")->assertOk()->assertJsonPath('pull_request.status', 'merged');
        $this->assertCount(1, $this->merges());
    }

    public function test_approve_after_refresh_sha_change_is_refused(): void
    {
        $pr = $this->pr();
        $id = $this->postJson("/api/v1/pull-requests/{$pr->id}/merge")->json('data.approval.id');
        $this->gh->headSha = 'pushedsha2';
        $this->postJson("/api/v1/pull-requests/{$pr->id}/refresh")->assertOk()->assertJsonPath('data.head_sha', 'pushedsha2');
        $this->assertSame('head_changed', ApprovalRequest::find($id)->payload['void_reason']);
        $this->as('ceo');
        $this->postJson("/api/v1/approvals/$id/approve")->assertStatus(409)->assertJsonPath('error.code', 'head_changed');
        $this->assertSame('rejected', ApprovalRequest::find($id)->status);
        $this->assertSame([], $this->merges());
    }

    public function test_base_retarget_is_refused_and_voids_approval(): void
    {
        $pr = $this->pr();
        $id = $this->postJson("/api/v1/pull-requests/{$pr->id}/merge")->json('data.approval.id');
        $this->gh->base = 'develop';
        $this->as('ceo');
        $this->postJson("/api/v1/approvals/$id/approve")->assertStatus(409)->assertJsonPath('error.code', 'base_changed');
        $this->assertSame('develop', $pr->fresh()->base_branch);
        $this->assertSame('rejected', ApprovalRequest::find($id)->status);
        $this->assertSame([], $this->merges());
        // Unprotected PR retargeted onto the protected default branch: the base is synced first, so it needs approval.
        $pr2 = $this->pr(false);
        $this->gh->base = 'release';
        $this->postJson("/api/v1/pull-requests/{$pr2->id}/merge")->assertStatus(202)->assertJsonPath('error.code', 'approval_required')
            ->assertJsonPath('data.approval.payload.base', 'release');
        $this->assertSame('release', $pr2->fresh()->base_branch);
        $this->assertSame([], $this->merges());
    }

    public function test_unprotected_merge_syncs_new_head_and_base_from_github_first(): void
    {
        $pr = $this->pr(false);
        $this->gh->headSha = 'pushedsha2';
        $this->gh->base = 'feature-base';
        $this->postJson("/api/v1/pull-requests/{$pr->id}/merge")->assertOk()->assertJsonPath('data.status', 'merged')
            ->assertJsonPath('data.head_sha', 'pushedsha2')->assertJsonPath('data.base_branch', 'feature-base');
        $this->assertSame([['mergePullRequest', 'acme/erp', 1, 'pushedsha2']], $this->merges());
        $this->assertDatabaseHas('audit_logs', ['action' => 'pr.head_sync', 'subject_id' => $pr->id]);
    }

    public function test_unprotected_missing_base_is_refused_before_merge(): void
    {
        $pr = $this->pr(false);
        $this->gh->base = '';
        $this->postJson("/api/v1/pull-requests/{$pr->id}/merge")->assertStatus(409)->assertJsonPath('error.code', 'base_unknown');
        $this->assertSame([], $this->merges());
    }

    public function test_refresh_holds_the_pr_row_lock(): void
    {
        $pr = $this->pr();
        $seen = null;
        $gh = new class extends FakeGitHubClient
        {
            public ?\Closure $onGet = null;

            public function getPullRequest(string $fullName, int $number): array
            {
                if ($this->onGet) {
                    ($this->onGet)();
                }

                return parent::getPullRequest($fullName, $number);
            }
        };
        $gh->onGet = function () use (&$seen) {
            $seen = DB::transactionLevel();
        };
        $this->app->instance(GitHubClient::class, $gh);
        $this->postJson("/api/v1/pull-requests/{$pr->id}/refresh")->assertOk();
        // RefreshDatabase wraps each test in one transaction; refresh adds its own.
        $this->assertGreaterThanOrEqual(2, $seen);
    }

    public function test_protection_normalises_names_and_always_covers_default_branch(): void
    {
        $pr = $this->pr();
        $repo = $pr->repository;
        $svc = app(PullRequestService::class);
        foreach ([[['refs/heads/main'], 'trunk'], [[' main'], 'trunk'], [[], 'main'], [['release'], 'refs/heads/main']] as [$branches, $default]) {
            $repo->update(['protected_branches' => $branches, 'default_branch' => $default]);
            $this->assertTrue($svc->isProtected($pr->fresh()), json_encode([$branches, $default]));
        }
        $repo->update(['protected_branches' => ['Main'], 'default_branch' => 'trunk']);
        $this->assertFalse($svc->isProtected($pr->fresh()));
        $repo->update(['protected_branches' => ['refs/heads/main'], 'default_branch' => 'trunk']);
        $this->postJson("/api/v1/pull-requests/{$pr->id}/merge")->assertStatus(202);
        $this->assertSame([], $this->merges());
    }

    public function test_protected_branch_globs_are_rejected(): void
    {
        $p = Project::firstOrCreate(['key' => 'ERP'], ['name' => 'ERP']);
        $this->as('admin');
        foreach (['release/*', 'ma?n'] as $glob) {
            $this->postJson("/api/v1/projects/{$p->id}/repositories", ['provider' => 'github', 'full_name' => 'acme/x', 'protected_branches' => ['main', $glob]])->assertStatus(422);
        }
        $this->postJson("/api/v1/projects/{$p->id}/repositories", ['provider' => 'github', 'full_name' => 'acme/x', 'protected_branches' => ['main', 'release/1.0']])->assertCreated();
    }

    public function test_task_no_longer_eligible_refuses_and_voids(): void
    {
        $pr = $this->pr();
        $id = $this->postJson("/api/v1/pull-requests/{$pr->id}/merge")->json('data.approval.id');
        Task::whereKey($pr->task_id)->update(['status' => 'running']);
        $this->as('ceo');
        $this->postJson("/api/v1/approvals/$id/approve")->assertStatus(409)->assertJsonPath('error.code', 'invalid_state');
        $this->assertSame('rejected', ApprovalRequest::find($id)->status);
        $this->assertSame([], $this->merges());
    }

    public function test_unavailable_during_merge_is_unknown_outcome_then_refresh_confirms(): void
    {
        $pr = $this->pr();
        $id = $this->postJson("/api/v1/pull-requests/{$pr->id}/merge")->json('data.approval.id');
        $gh = new class extends FakeGitHubClient
        {
            public bool $dropOnMerge = true;

            public function mergePullRequest(string $fullName, int $number, string $sha): array
            {
                $this->calls[] = ['mergePullRequest', $fullName, $number, $sha];
                if ($this->dropOnMerge) {
                    throw new \App\Services\GitHub\GitHubUnavailable('connection timed out');
                }

                return parent::mergePullRequest($fullName, $number, $sha);
            }
        };
        $this->gh = $gh;
        $this->app->instance(GitHubClient::class, $gh);
        $this->as('ceo');
        $r = $this->postJson("/api/v1/approvals/$id/approve")->assertStatus(503)->assertJsonPath('error.code', 'github_unavailable');
        $this->assertStringContainsString('Refresh', $r->json('error.message'));
        $this->assertDatabaseHas('audit_logs', ['action' => 'pr.merge.unknown', 'outcome' => 'denied', 'subject_id' => $pr->id]);
        $meta = json_decode((string) DB::table('audit_logs')->where('action', 'pr.merge.unknown')->value('meta'), true);
        $this->assertSame('fakesha1', $meta['sha']);
        $a = ApprovalRequest::find($id);
        $this->assertSame('rejected', $a->status);
        $this->assertSame('github_unavailable', $a->payload['void_reason']);
        $this->assertSame('open', $pr->fresh()->status);
        $this->postJson("/api/v1/approvals/$id/approve")->assertStatus(409);
        // GitHub actually merged it: refresh records the real state.
        $gh->merged = true;
        $gh->state = 'closed';
        $this->as('manager');
        $this->postJson("/api/v1/pull-requests/{$pr->id}/refresh")->assertOk()->assertJsonPath('data.status', 'merged');
    }

    public function test_http_client_connection_failure_on_merge_is_unknown_outcome(): void
    {
        $this->assertAmbiguousMerge('connection', Http::failedConnection('cURL error 28: timed out'));
    }

    public function test_http_client_5xx_on_merge_is_unknown_outcome(): void
    {
        $this->assertAmbiguousMerge('server', Http::response(['message' => 'boom'], 500));
    }

    private function assertAmbiguousMerge(string $label, mixed $mergeResponse): void
    {
        $pr = $this->pr();
        $id = $this->postJson("/api/v1/pull-requests/{$pr->id}/merge")->json('data.approval.id');
        Http::fake([
            'api.github.com/repos/acme/erp/pulls/1/merge' => $mergeResponse,
            'api.github.com/repos/acme/erp/pulls/1' => Http::response(['state' => 'open', 'merged' => false, 'html_url' => 'u', 'head' => ['sha' => 'fakesha1'], 'base' => ['ref' => 'main']]),
        ]);
        $this->app->instance(GitHubClient::class, new HttpGitHubClient('https://api.github.com', 'configured-secret'));
        $this->as('ceo');
        $r = $this->postJson("/api/v1/approvals/$id/approve")->assertStatus(503)->assertJsonPath('error.code', 'github_unavailable');
        $this->assertStringContainsString('Refresh', $r->json('error.message'), $label);
        $this->assertSame(1, DB::table('audit_logs')->where('action', 'pr.merge.unknown')->where('subject_id', $pr->id)->count(), $label);
        $a = ApprovalRequest::find($id);
        $this->assertSame('rejected', $a->status, $label);
        $this->assertSame('github_unavailable', $a->payload['void_reason'], $label);
        $this->assertSame('open', $pr->fresh()->status, $label);
        $this->assertStringContainsString('merge_unknown', (string) $pr->fresh()->merge_error, $label);
    }

    public function test_http_client_definite_4xx_merge_failure_keeps_error_path(): void
    {
        $pr = $this->pr();
        $id = $this->postJson("/api/v1/pull-requests/{$pr->id}/merge")->json('data.approval.id');
        Http::fake([
            'api.github.com/repos/acme/erp/pulls/1/merge' => Http::response(['message' => 'Head branch was modified'], 409),
            'api.github.com/repos/acme/erp/pulls/1' => Http::response(['state' => 'open', 'merged' => false, 'html_url' => 'u', 'head' => ['sha' => 'fakesha1'], 'base' => ['ref' => 'main']]),
        ]);
        $this->app->instance(GitHubClient::class, new HttpGitHubClient('https://api.github.com', 'configured-secret'));
        $this->as('ceo');
        $this->postJson("/api/v1/approvals/$id/approve")->assertStatus(502)->assertJsonPath('error.code', 'github_error');
        $this->assertDatabaseMissing('audit_logs', ['action' => 'pr.merge.unknown']);
        $this->assertSame('github_error', ApprovalRequest::find($id)->payload['void_reason']);
        $this->assertStringContainsString('Head branch was modified', (string) $pr->fresh()->merge_error);
    }

    public function test_missing_github_base_is_refused(): void
    {
        $pr = $this->pr(false);
        $this->gh->base = '';
        $this->postJson("/api/v1/pull-requests/{$pr->id}/merge")->assertStatus(409)->assertJsonPath('error.code', 'base_unknown');
        $pr2 = $this->pr();
        $this->postJson("/api/v1/pull-requests/{$pr2->id}/merge")->assertStatus(409)->assertJsonPath('error.code', 'base_unknown');
        $this->assertSame([], $this->merges());
        $this->assertSame(0, ApprovalRequest::count());
    }

    public function test_approval_for_another_base_is_void(): void
    {
        $pr = $this->pr();
        $ceo = User::factory()->create(['role' => 'ceo']);
        $a = ApprovalRequest::create(['type' => 'pr_merge', 'status' => 'approved', 'decided_by' => $ceo->id, 'idempotency_key' => uniqid(),
            'payload' => ['pr_id' => $pr->id, 'head_sha' => 'fakesha1', 'base' => 'develop']]);
        try {
            app(PullRequestService::class)->executeMerge($pr, $ceo, $a);
            $this->fail('approval for another base accepted');
        } catch (PullRequestRefused $e) {
            $this->assertSame('base_changed', $e->errorCode);
        }
        $this->assertSame('base_changed', $a->fresh()->payload['void_reason']);
        $this->assertSame('rejected', $a->fresh()->status);
        $this->assertSame([], $this->merges());
    }

    public function test_manager_cannot_approve_budget_or_memory_requests(): void
    {
        $budget = ApprovalRequest::create(['type' => 'budget_increase', 'status' => 'pending', 'payload' => ['project_id' => 'x', 'to' => 1]]);
        $memory = ApprovalRequest::create(['type' => 'memory_note', 'status' => 'pending', 'payload' => []]);
        $this->as('manager');
        $this->postJson("/api/v1/approvals/{$budget->id}/approve")->assertForbidden();
        $this->postJson("/api/v1/approvals/{$memory->id}/approve")->assertForbidden();
        $this->assertSame('pending', $budget->fresh()->status);
        $this->assertSame('pending', $memory->fresh()->status);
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
        $this->postJson("/api/v1/approvals/{$a->id}/approve")->assertOk(); // idempotent replay: no second audit row
        $this->assertSame(1, DB::table('audit_logs')->where('action', 'approval.approve')->where('subject_id', $a->id)->count());
        $this->assertDatabaseHas('audit_logs', ['action' => 'approval.approve', 'subject_id' => $a->id, 'outcome' => 'allowed']);
        $this->assertSame('hire', json_decode((string) DB::table('audit_logs')->where('action', 'approval.approve')->where('subject_id', $a->id)->value('meta'), true)['type']);
    }
}
