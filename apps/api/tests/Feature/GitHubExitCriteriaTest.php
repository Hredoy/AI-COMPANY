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
use App\Services\GitHub\HttpGitHubClient;
use App\Services\GitHub\NullGitHubClient;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

/** Phase 10 exit criteria 1-6, walked through the HTTP API. */
class GitHubExitCriteriaTest extends TestCase
{
    use RefreshDatabase;

    private const SECRET = 'LEAKTOKEN-7f3a9c1d-do-not-print';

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

    /** Opens a PR through the API. Unprotected PRs sit on a non-default, non-protected base. */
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
            $r->update(['default_branch' => 'release', 'protected_branches' => ['release']]);
        }

        return PullRequest::findOrFail($id);
    }

    private function merges(): array
    {
        return array_values(array_filter($this->gh->calls, fn ($c) => $c[0] === 'mergePullRequest'));
    }

    private function finding(PullRequest $pr, string $severity): void
    {
        Finding::create(['task_id' => $pr->task_id, 'stage' => 'security', 'severity' => $severity, 'title' => 'Issue', 'detail' => '', 'status' => 'open', 'source' => 'human']);
    }

    /** @var array<string,mixed> "METHOD /path" => response */
    private array $script = [];

    private int $nextNumber = 1;

    /**
     * Real HttpGitHubClient bound once (the router caches controllers per route, so the client must not change
     * between requests); the faked HTTP responses are swapped through $this->script instead.
     */
    private function bootHttp(): void
    {
        config(['github.token' => self::SECRET]);
        Http::fake(function ($req) {
            $key = $req->method().' '.parse_url($req->url(), PHP_URL_PATH);

            return $this->script[$key] ?? Http::response(['message' => 'unscripted '.$key], 404);
        });
        $this->app->instance(GitHubClient::class, new HttpGitHubClient('https://api.github.com', self::SECRET));
    }

    private function script(array $routes): void
    {
        $n = $this->nextNumber;
        $this->script = ['POST /repos/acme/erp/pulls' => Http::response(['number' => $n, 'html_url' => "https://github.com/acme/erp/pull/$n", 'head' => ['sha' => 'fakesha1']], 201)] + $routes;
    }

    private function prJson(string $sha = 'fakesha1'): array
    {
        return ['state' => 'open', 'merged' => false, 'html_url' => 'u', 'head' => ['sha' => $sha], 'base' => ['ref' => 'main']];
    }

    public function test_1_protected_merge_needs_ceo_approval_merges_once_then_409(): void
    {
        $pr = $this->pr();
        $r = $this->postJson("/api/v1/pull-requests/{$pr->id}/merge")->assertStatus(202)->assertJsonPath('error.code', 'approval_required');
        $id = $r->json('data.approval.id');
        $this->assertSame([], $this->merges());
        $this->assertSame('open', $pr->fresh()->status);

        // Every non-CEO role is refused on the approval, and nothing merges.
        foreach (['viewer', 'manager', 'admin'] as $role) {
            $this->as($role);
            $this->postJson("/api/v1/approvals/$id/approve")->assertForbidden();
            $this->postJson("/api/v1/approvals/$id/reject")->assertForbidden();
        }
        $this->assertSame('pending', ApprovalRequest::find($id)->status);
        $this->assertSame([], $this->merges());
        // Viewers cannot request the merge either.
        $this->as('viewer');
        $this->postJson("/api/v1/pull-requests/{$pr->id}/merge")->assertForbidden();

        $this->as('ceo');
        $this->postJson("/api/v1/approvals/$id/approve")->assertOk()->assertJsonPath('pull_request.status', 'merged');
        $this->assertSame([['mergePullRequest', 'acme/erp', 1, 'fakesha1']], $this->merges());
        $this->postJson("/api/v1/approvals/$id/approve")->assertStatus(409);
        $this->as('manager');
        $this->postJson("/api/v1/pull-requests/{$pr->id}/merge")->assertStatus(409);
        $this->assertCount(1, $this->merges());
        $this->assertSame('merged', $pr->fresh()->status);
    }

    public function test_2_head_change_after_approval_request_refuses_and_voids(): void
    {
        $pr = $this->pr();
        $id = $this->postJson("/api/v1/pull-requests/{$pr->id}/merge")->json('data.approval.id');
        $this->gh->headSha = 'pushedsha2';
        $this->as('ceo');
        $this->postJson("/api/v1/approvals/$id/approve")->assertStatus(409)->assertJsonPath('error.code', 'head_changed');
        $this->assertSame([], $this->merges());
        $this->assertSame('rejected', ApprovalRequest::find($id)->status);
        $this->postJson("/api/v1/approvals/$id/approve")->assertStatus(409);
        $this->assertSame([], $this->merges());
        $this->assertSame('open', $pr->fresh()->status);
    }

    public function test_3a_open_critical_finding_blocks_unprotected(): void
    {
        $pr = $this->pr(false);
        $this->finding($pr, 'critical');
        $this->postJson("/api/v1/pull-requests/{$pr->id}/merge")->assertStatus(409)->assertJsonPath('error.code', 'release_blocked');
        $this->assertSame([], $this->merges());
        $this->assertSame('open', $pr->fresh()->status);
    }

    public function test_3b_open_high_finding_blocks_unprotected(): void
    {
        $pr = $this->pr(false);
        $this->finding($pr, 'high');
        $this->postJson("/api/v1/pull-requests/{$pr->id}/merge")->assertStatus(409)->assertJsonPath('error.code', 'release_blocked');
        $this->assertSame([], $this->merges());
        $this->assertSame('open', $pr->fresh()->status);
    }

    public function test_3c_open_high_finding_blocks_protected_at_approval(): void
    {
        $p = $this->pr();
        $id = $this->postJson("/api/v1/pull-requests/{$p->id}/merge")->json('data.approval.id');
        $this->finding($p, 'high');
        $this->as('ceo');
        $this->postJson("/api/v1/approvals/$id/approve")->assertStatus(409)->assertJsonPath('error.code', 'release_blocked');
        $this->assertSame([], $this->merges());
        $this->assertSame('open', $p->fresh()->status);
    }

    public function test_4_unprotected_base_merges_directly_for_manager(): void
    {
        $pr = $this->pr(false);
        $this->as('viewer');
        $this->postJson("/api/v1/pull-requests/{$pr->id}/merge")->assertForbidden();
        $this->assertSame([], $this->merges());
        $this->as('manager');
        $this->postJson("/api/v1/pull-requests/{$pr->id}/merge")->assertOk()->assertJsonPath('data.status', 'merged');
        $this->assertCount(1, $this->merges());
        $this->assertSame(0, ApprovalRequest::count());
        $this->assertSame('merged', $pr->fresh()->status);
    }

    public function test_5_unconfigured_github_reports_unavailable_and_records_nothing_merged(): void
    {
        $protected = $this->pr();
        // Seeded directly: the router caches controller instances per route, so the merge route must not be hit before the swap.
        $id = ApprovalRequest::create(['type' => 'pr_merge', 'status' => 'pending', 'subject_id' => $protected->task_id, 'idempotency_key' => "pr-merge:{$protected->id}:0",
            'payload' => ['pr_id' => $protected->id, 'head_sha' => 'fakesha1', 'base' => 'main', 'number' => 1]])->id;
        $this->app->instance(GitHubClient::class, new NullGitHubClient);

        $this->postJson("/api/v1/pull-requests/{$protected->id}/refresh")->assertStatus(503)->assertJsonPath('error.code', 'github_unavailable');
        $this->postJson("/api/v1/pull-requests/{$protected->id}/merge")->assertStatus(503)->assertJsonPath('error.code', 'github_unavailable');
        $this->as('ceo');
        $this->postJson("/api/v1/approvals/$id/approve")->assertStatus(503)->assertJsonPath('error.code', 'github_unavailable');
        $this->assertSame(0, PullRequest::where('status', 'merged')->count());
        $this->assertSame(0, PullRequest::whereNotNull('merged_by')->count());
        $this->assertSame('open', $protected->fresh()->status);
        $this->assertDatabaseMissing('audit_logs', ['action' => 'pr.merge', 'outcome' => 'allowed']);
        $this->assertSame([], $this->merges());
    }

    public function test_5c_unconfigured_github_blocks_opening_a_pull_request(): void
    {
        $this->app->instance(GitHubClient::class, new NullGitHubClient);
        $p = Project::create(['key' => 'ERP', 'name' => 'ERP']);
        $r = ProjectRepository::create(['project_id' => $p->id, 'full_name' => 'acme/erp', 'provider' => 'github', 'protected_branches' => ['main'], 'default_branch' => 'main']);
        $t = Task::create(['project_id' => $p->id, 'origin' => 'api', 'title' => 'T', 'description' => 'd', 'task_class' => 'coding', 'priority' => 3, 'status' => 'awaiting_approval', 'fingerprint' => sha1(uniqid())]);
        $d = Department::create(['key' => 'engineering', 'name' => 'Engineering']);
        $e = Employee::create(['employee_id' => 'BE-001', 'name' => 'x', 'role' => 'Dev', 'department_id' => $d->id, 'status' => 'active']);
        AgentSession::create(['employee_id' => $e->id, 'project_id' => $p->id, 'repository_id' => $r->id, 'task_id' => $t->id, 'task_ref' => 'T', 'idempotency_key' => uniqid(), 'worktree_path' => 'w', 'branch' => 'feature/x', 'status' => 'completed']);
        $this->as('manager');
        $this->postJson("/api/v1/tasks/{$t->id}/pull-requests")->assertStatus(503)->assertJsonPath('error.code', 'github_unavailable');
        $this->assertSame(0, PullRequest::count());
    }

    public function test_5b_unconfigured_github_blocks_direct_merge_of_unprotected(): void
    {
        $pr = $this->pr(false);
        $this->app->instance(GitHubClient::class, new NullGitHubClient);
        $this->postJson("/api/v1/pull-requests/{$pr->id}/merge")->assertStatus(503)->assertJsonPath('error.code', 'github_unavailable');
        $this->assertSame('open', $pr->fresh()->status);
        $this->assertNull($pr->fresh()->merged_by);
        $this->assertDatabaseMissing('audit_logs', ['action' => 'pr.merge', 'outcome' => 'allowed']);
    }

    public function test_6_token_never_appears_in_responses_audit_pr_or_approval_rows(): void
    {
        $log = storage_path('logs/laravel.log');
        @file_put_contents($log, '');
        $this->bootHttp();
        $leaks = ['LEAKTOKEN', rawurlencode(self::SECRET), urlencode(self::SECRET)];
        $bodies = [];

        // (b) protected PR #1: CEO approval hits a GitHub 409 echoing the url-encoded token.
        $this->script([]);
        $b = $this->pr();
        $this->script(['GET /repos/acme/erp/pulls/1' => Http::response($this->prJson())]);
        $r = $this->postJson("/api/v1/pull-requests/{$b->id}/merge")->assertStatus(202);
        $id = $r->json('data.approval.id');
        $bodies[] = $r->getContent();
        $this->script([
            'GET /repos/acme/erp/pulls/1' => Http::response($this->prJson()),
            'PUT /repos/acme/erp/pulls/1/merge' => Http::response(['message' => 'Protected branch rule: '.rawurlencode(self::SECRET)], 409),
        ]);
        $this->as('ceo');
        $r = $this->postJson("/api/v1/approvals/$id/approve")->assertStatus(502)->assertJsonPath('error.code', 'github_error');
        $bodies[] = $r->getContent();

        // (c) ambiguous 500 echoing the token on a fresh protected request.
        $this->as('manager');
        $r = $this->postJson("/api/v1/pull-requests/{$b->id}/merge")->assertStatus(202);
        $id2 = $r->json('data.approval.id');
        $this->script([
            'GET /repos/acme/erp/pulls/1' => Http::response($this->prJson()),
            'PUT /repos/acme/erp/pulls/1/merge' => Http::response(['message' => 'boom '.self::SECRET], 500),
        ]);
        $this->as('ceo');
        $r = $this->postJson("/api/v1/approvals/$id2/approve")->assertStatus(503)->assertJsonPath('error.code', 'github_unavailable');
        $bodies[] = $r->getContent();

        // (d) refresh failing with the token echoed.
        $this->script(['GET /repos/acme/erp/pulls/1' => Http::response(['message' => 'Not found '.self::SECRET], 404)]);
        $this->as('manager');
        $bodies[] = $this->postJson("/api/v1/pull-requests/{$b->id}/refresh")->getContent();
        $bodies[] = $this->getJson("/api/v1/tasks/{$b->task_id}/pull-requests")->getContent();

        // (a) unprotected direct merge, GitHub 409 echoing the token (PR #2).
        $this->nextNumber = 2;
        $this->script([]);
        $a = $this->pr(false);
        $this->script([
            'GET /repos/acme/erp/pulls/2' => Http::response($this->prJson()),
            'PUT /repos/acme/erp/pulls/2/merge' => Http::response(['message' => 'Merge conflict for '.self::SECRET], 409),
        ]);
        $r = $this->postJson("/api/v1/pull-requests/{$a->id}/merge")->assertStatus(502)->assertJsonPath('error.code', 'github_error');
        $bodies[] = $r->getContent();
        // Non-vacuous: the upstream message was recorded, but redacted.
        $this->assertStringContainsString('Merge conflict', (string) $a->fresh()->merge_error);
        $this->assertStringContainsString('[redacted]', (string) $a->fresh()->merge_error);
        $this->assertSame(self::SECRET, config('github.token'));

        $haystacks = [
            'responses' => implode("\n", $bodies),
            'audit_logs' => DB::table('audit_logs')->get()->toJson(),
            'pull_requests' => DB::table('pull_requests')->get()->toJson(),
            'approval_requests' => DB::table('approval_requests')->get()->toJson(),
            'laravel.log' => (string) @file_get_contents($log),
        ];
        // Control: the sweep is looking at real data.
        $this->assertGreaterThanOrEqual(2, ApprovalRequest::count());
        $this->assertStringContainsString('github_error', $haystacks['approval_requests']);
        $this->assertStringContainsString('pr.merge', $haystacks['audit_logs']);
        $this->assertStringContainsString('github_unavailable', $haystacks['responses']);
        foreach ($haystacks as $name => $text) {
            foreach ($leaks as $needle) {
                $this->assertStringNotContainsString($needle, $text, "$name leaked the token");
            }
        }
    }
}
