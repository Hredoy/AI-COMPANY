<?php

namespace Tests\Feature;

use App\Models\Action;
use App\Models\WorkDocument;
use App\Services\Sandbox;
use App\Services\Tenant;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class GatewayTest extends TestCase
{
    use RefreshDatabase;

    private int $workspace;

    /** @var list<string> */
    private array $ran = [];

    protected function setUp(): void
    {
        parent::setUp();
        $user = $this->owner();
        $this->actingAs($user);
        $this->workspace = $user->workspace_id;
        $this->app->instance(Sandbox::class, new class($this->ran) extends Sandbox
        {
            public function __construct(private array &$ran) {}

            public function run(string $language, string $code): array
            {
                $this->ran[] = $code;

                return [true, 'ran'];
            }
        });
    }

    private function propose(array $actions): void
    {
        $this->postJson('/api/chat', ['text' => 'do it'])->assertCreated();
        $job = $this->runner('claim')->json();
        $this->runner("w/{$job['workspace']}/runs/{$job['id']}/finish", ['ok' => true, 'output' => json_encode([
            'display_text' => 'ok', 'speech_text' => 'ok', 'title' => 't', 'goal' => 'g', 'success_test' => 's', 'priority' => 'normal',
            'deadline' => null, 'category' => 'c', 'question' => null, 'memories' => [], 'actions' => $actions,
        ])])->assertOk();
    }

    private function document(): void
    {
        $this->propose([['type' => 'save_document', 'name' => 'plan', 'content' => 'text', 'reason' => 'keep']]);
    }

    private function deletion(): array
    {
        $this->document();
        $this->propose([['type' => 'delete_document', 'name' => 'plan', 'reason' => 'old']]);

        return collect($this->getJson('/api/state')->json('actions'))->firstWhere('type', 'delete_document');
    }

    private function documents(): int
    {
        return Tenant::run($this->workspace, fn () => WorkDocument::count());
    }

    public function test_low_level_actions_run_and_saving_never_overwrites(): void
    {
        $this->document();
        $this->document();
        $this->propose([['type' => 'run_code', 'language' => 'php', 'code' => '<?php echo 1;', 'reason' => 'check']]);

        $this->assertSame(2, $this->documents());
        $this->assertSame(['<?php echo 1;'], $this->ran);
    }

    public function test_a_restricted_action_does_nothing_until_approved(): void
    {
        $action = $this->deletion();
        $this->assertSame('waiting', $action['status']);
        $this->assertSame(1, $this->documents());

        // Saying yes in chat or by voice is not an approval.
        $this->postJson('/api/chat', ['text' => 'yes, delete it', 'source' => 'voice']);
        $this->assertSame(1, $this->documents());

        $this->postJson("/api/actions/{$action['id']}/approve", ['hash' => $action['hash']])->assertOk()->assertJsonPath('status', 'done');
        $this->assertSame(0, $this->documents());
    }

    public function test_an_approval_works_once(): void
    {
        $action = $this->deletion();
        $this->postJson("/api/actions/{$action['id']}/approve", ['hash' => $action['hash']])->assertOk();
        $this->document();
        $this->postJson("/api/actions/{$action['id']}/approve", ['hash' => $action['hash']])->assertStatus(409);
        $this->assertSame(1, $this->documents());
    }

    public function test_changed_arguments_void_the_approval(): void
    {
        $action = $this->deletion();
        Tenant::run($this->workspace, fn () => Action::whereKey($action['id'])->update(['arguments' => '{"name":"everything"}']));
        $this->postJson("/api/actions/{$action['id']}/approve", ['hash' => $action['hash']])->assertStatus(409);
        $this->postJson("/api/actions/{$action['id']}/approve", ['hash' => str_repeat('0', 64)])->assertStatus(409);
        $this->assertSame(1, $this->documents());
    }

    public function test_expired_rejected_and_killed_actions_cannot_run(): void
    {
        $action = $this->deletion();
        $approve = fn () => $this->postJson("/api/actions/{$action['id']}/approve", ['hash' => $action['hash']]);

        $this->postJson('/api/kill', ['on' => true]);
        $approve()->assertStatus(423);
        $this->postJson('/api/kill', ['on' => false]);
        $this->travel(25)->hours();
        $approve()->assertStatus(409);
        $this->travelBack();
        $this->postJson("/api/actions/{$action['id']}/reject")->assertOk();
        $approve()->assertStatus(409);
        $this->assertSame(1, $this->documents());
    }

    public function test_another_workspace_and_the_runner_cannot_approve(): void
    {
        $action = $this->deletion();
        $this->app['auth']->guard()->logout();
        $this->withToken('test-runner-token')->postJson("/api/actions/{$action['id']}/approve", ['hash' => $action['hash']])->assertUnauthorized();
        $this->actingAs($this->owner('other@company.test'))
            ->postJson("/api/actions/{$action['id']}/approve", ['hash' => $action['hash']])->assertNotFound();
        $this->assertSame(1, $this->documents());
    }

    public function test_unknown_or_malformed_proposals_are_refused(): void
    {
        $this->document();
        $this->propose([
            ['type' => 'bank_transfer', 'name' => 'x', 'reason' => 'r'],
            ['type' => 'delete_document', 'name' => ['plan'], 'reason' => 'r'],
            ['type' => 'run_code', 'language' => 'bash', 'code' => 'ls', 'reason' => 'r'],
        ]);
        $statuses = collect($this->getJson('/api/state')->json('actions'))->where('type', '!=', 'save_document')->pluck('status')->unique()->values()->all();
        $this->assertSame(['refused'], $statuses);
        $this->assertSame([], $this->ran);
        $this->assertSame(1, $this->documents());
    }
}
