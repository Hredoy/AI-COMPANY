<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class LlmTest extends TestCase
{
    use RefreshDatabase;

    private const WORKER = 'http://worker.test';

    protected function setUp(): void
    {
        parent::setUp();
        config(['agents.worker_manager_url' => self::WORKER, 'agents.internal_key' => 'internal-k']);
    }

    private function as(string $role): User
    {
        $u = User::factory()->create(['role' => $role]);
        $this->actingAs($u, 'sanctum');

        return $u;
    }

    /** @return array<string,mixed> */
    private function profile(array $over = []): array
    {
        return array_merge([
            'id' => 'claude-aico', 'name' => 'Claude Code', 'kind' => 'claude-code', 'authMode' => 'subscription', 'enabled' => true,
            'fallbackOnly' => false, 'baseUrl' => null, 'model' => null, 'models' => [], 'apiKeyEnv' => null, 'apiKeyPresent' => null,
            'configDir' => 'E:\\profiles\\claude-aico', 'maxConcurrent' => 1, 'allowedTaskClasses' => ['coding', 'chat'], 'active' => 0,
            'coolingUntil' => null, 'status' => 'connected', 'ok' => true, 'reason' => null, 'loginExpiresAt' => null, 'plan' => 'max',
            'checkedAt' => '2026-11-10T10:00:00.000Z', 'fix' => [], 'canSignIn' => false,
        ], $over);
    }

    public function test_ceo_and_admin_can_list_but_manager_and_guests_cannot(): void
    {
        Http::fake([self::WORKER.'/profiles*' => Http::response(['profiles' => [$this->profile()]])]);

        $this->getJson('/api/v1/llms')->assertStatus(401);
        $this->as('manager');
        $this->getJson('/api/v1/llms')->assertStatus(403);
        $this->as('admin');
        $this->getJson('/api/v1/llms')->assertOk()->assertJsonPath('data.0.id', 'claude-aico');
        $this->as('ceo');
        $this->getJson('/api/v1/llms')->assertOk()->assertJsonPath('data.0.status', 'connected');
    }

    public function test_list_sends_the_internal_key_and_asks_for_a_fresh_check_by_default(): void
    {
        Http::fake([self::WORKER.'/profiles*' => Http::response(['profiles' => []])]);
        $this->as('ceo');
        $this->getJson('/api/v1/llms')->assertOk();
        $this->getJson('/api/v1/llms?refresh=0')->assertOk();

        Http::assertSent(fn ($r) => $r->url() === self::WORKER.'/profiles?refresh=1' && $r->hasHeader('X-Internal-Key', 'internal-k'));
        Http::assertSent(fn ($r) => $r->url() === self::WORKER.'/profiles?refresh=0');
    }

    public function test_list_forwards_only_known_fields_and_redacts_secret_looking_text(): void
    {
        $leaky = $this->profile([
            'id' => 'omni', 'status' => 'problem', 'ok' => false,
            'reason' => 'Gateway said: Authorization: Bearer sk-live-ABCDEF1234567890 was refused',
            'fix' => ['Use key sk-live-ABCDEF1234567890 here'],
            'apiKey' => 'sk-live-ABCDEF1234567890', 'secret' => 'hunter2-hunter2', 'env' => ['TOKEN' => 'abcdefghijklmnopqrstuvwxyz123456'],
        ]);
        Http::fake([self::WORKER.'/profiles*' => Http::response(['profiles' => [$leaky]])]);
        $this->as('ceo');

        $res = $this->getJson('/api/v1/llms')->assertOk();
        $body = $res->getContent();
        $this->assertStringNotContainsString('sk-live-ABCDEF1234567890', $body);
        $this->assertStringNotContainsString('hunter2', $body);
        $this->assertStringNotContainsString('abcdefghijklmnopqrstuvwxyz123456', $body);
        $this->assertArrayNotHasKey('apiKey', $res->json('data.0'));
        $this->assertArrayNotHasKey('secret', $res->json('data.0'));
        $this->assertSame('omni', $res->json('data.0.id'));
        $this->assertStringContainsString('refused', (string) $res->json('data.0.reason')); // the useful part stays
    }

    public function test_worker_down_gives_a_readable_502(): void
    {
        Http::fake([self::WORKER.'/*' => fn () => throw new ConnectionException('refused')]);
        $this->as('ceo');
        $this->getJson('/api/v1/llms')->assertStatus(502)->assertJsonPath('error.code', 'worker_unreachable');
        $this->postJson('/api/v1/llms/claude-aico/test')->assertStatus(502)->assertJsonPath('error.code', 'worker_unreachable');
    }

    public function test_worker_not_configured_is_reported_not_attempted(): void
    {
        config(['agents.internal_key' => '']);
        Http::fake();
        $this->as('ceo');
        $this->getJson('/api/v1/llms')->assertStatus(502)->assertJsonPath('error.code', 'worker_not_configured');
        Http::assertNothingSent();
    }

    public function test_live_test_is_audited_with_the_outcome_and_never_stores_the_reply(): void
    {
        Http::fake([self::WORKER.'/profiles/claude-aico/test' => Http::response([
            'ok' => true, 'text' => 'ready', 'ms' => 812, 'cents' => 2, 'simulated' => false, 'model' => 'sonnet', 'profile' => 'claude-aico',
        ])]);
        $u = $this->as('ceo');

        $this->postJson('/api/v1/llms/claude-aico/test')->assertOk()
            ->assertJsonPath('data.text', 'ready')->assertJsonPath('data.ms', 812)->assertJsonPath('data.simulated', false)->assertJsonPath('data.model', 'sonnet');

        $row = DB::table('audit_logs')->where('action', 'llm.test')->first();
        $this->assertNotNull($row);
        $this->assertSame($u->id, $row->actor_id);
        $meta = json_decode((string) $row->meta, true);
        $this->assertSame('claude-aico', $meta['profile']);
        $this->assertSame('ok', $meta['result']);
        $this->assertStringNotContainsString('ready', (string) $row->meta);
    }

    public function test_worker_refusals_map_to_stable_codes_and_fixed_messages(): void
    {
        Http::fake([
            self::WORKER.'/profiles/busy/test' => Http::response(['error' => 'turn_failed', 'reason' => 'busy', 'message' => 'Authorization: Bearer sk-live-ABCDEF1234567890'], 409),
            self::WORKER.'/profiles/cool/test' => Http::response(['error' => 'turn_failed', 'reason' => 'cooling', 'message' => 'x'], 409),
            self::WORKER.'/profiles/slow/test' => Http::response(['error' => 'turn_failed', 'reason' => 'timeout', 'message' => 'x'], 504),
            self::WORKER.'/profiles/bad/test' => Http::response(['error' => 'turn_failed', 'reason' => 'auth', 'message' => 'x'], 502),
            self::WORKER.'/profiles/gone/test' => Http::response(['error' => 'not_found', 'message' => 'Unknown profile.'], 404),
        ]);
        $this->as('ceo');

        $busy = $this->postJson('/api/v1/llms/busy/test')->assertStatus(409)->assertJsonPath('error.code', 'busy');
        $this->assertStringNotContainsString('sk-live', $busy->getContent());
        $this->postJson('/api/v1/llms/cool/test')->assertStatus(409)->assertJsonPath('error.code', 'cooling');
        $this->postJson('/api/v1/llms/slow/test')->assertStatus(504)->assertJsonPath('error.code', 'timeout');
        $this->postJson('/api/v1/llms/bad/test')->assertStatus(502)->assertJsonPath('error.code', 'auth');
        $this->postJson('/api/v1/llms/gone/test')->assertStatus(404)->assertJsonPath('error.code', 'not_found');

        $byProfile = [];
        foreach (DB::table('audit_logs')->where('action', 'llm.test')->pluck('meta') as $m) {
            $d = json_decode((string) $m, true);
            $byProfile[$d['profile']] = $d['result'];
        }
        $this->assertSame(['busy' => 'refused', 'cool' => 'refused', 'slow' => 'failed', 'bad' => 'failed', 'gone' => 'refused'], $byProfile);
    }

    public function test_test_and_login_are_throttled_to_six_a_minute(): void
    {
        Http::fake([self::WORKER.'/profiles/*' => Http::response(['ok' => true, 'text' => 'ready', 'ms' => 1, 'cents' => 0, 'simulated' => false, 'model' => null, 'profile' => 'p'])]);
        $this->as('ceo');
        for ($i = 0; $i < 6; $i++) {
            $this->postJson('/api/v1/llms/p/test')->assertOk();
        }
        $this->postJson('/api/v1/llms/p/test')->assertStatus(429);
    }

    public function test_sign_in_start_and_status_are_proxied_and_audited(): void
    {
        Http::fake([
            self::WORKER.'/profiles/claude-aico/login' => fn ($r) => $r->method() === 'POST'
                ? Http::response(['started' => true])
                : Http::response(['running' => true, 'startedAt' => 1, 'url' => 'https://claude.ai/oauth/authorize?x=1', 'exitCode' => null, 'output' => 'raw secret output']),
        ]);
        $this->as('ceo');

        $this->postJson('/api/v1/llms/claude-aico/login')->assertOk()->assertJsonPath('data.started', true);
        $status = $this->getJson('/api/v1/llms/claude-aico/login')->assertOk();
        $status->assertJsonPath('data.running', true)->assertJsonPath('data.url', 'https://claude.ai/oauth/authorize?x=1');
        $this->assertArrayNotHasKey('output', $status->json('data'));

        $row = DB::table('audit_logs')->where('action', 'llm.login.start')->first();
        $this->assertNotNull($row);
        $this->assertSame('claude-aico', json_decode((string) $row->meta, true)['profile']);
    }

    public function test_login_refusal_for_an_api_key_profile_is_a_422(): void
    {
        Http::fake([self::WORKER.'/profiles/omni/login' => Http::response(['error' => 'login_failed', 'reason' => 'not_subscription', 'message' => 'x'], 422)]);
        $this->as('ceo');
        $this->postJson('/api/v1/llms/omni/login')->assertStatus(422)->assertJsonPath('error.code', 'not_subscription');
    }

    public function test_a_login_url_that_is_not_https_is_never_forwarded(): void
    {
        Http::fake([self::WORKER.'/profiles/p/login' => Http::response(['running' => true, 'startedAt' => 1, 'url' => 'javascript:alert(1)', 'exitCode' => null])]);
        $this->as('ceo');
        $this->getJson('/api/v1/llms/p/login')->assertOk()->assertJsonPath('data.url', null);
    }

    public function test_a_login_url_with_control_characters_is_never_forwarded(): void
    {
        Http::fake([self::WORKER.'/profiles/p/login' => Http::response(['running' => true, 'startedAt' => 1, 'url' => "https://claude.ai/x\x1b[31m", 'exitCode' => null])]);
        $this->as('ceo');
        $this->getJson('/api/v1/llms/p/login')->assertOk()->assertJsonPath('data.url', null);
    }

    public function test_profile_ids_with_odd_characters_never_reach_the_worker(): void
    {
        Http::fake();
        $this->as('ceo');
        $this->postJson('/api/v1/llms/'.rawurlencode('a b/../x').'/test')->assertStatus(404);
        $this->postJson('/api/v1/llms/'.rawurlencode('x;y').'/login')->assertStatus(404);
        Http::assertNothingSent();
    }
}
