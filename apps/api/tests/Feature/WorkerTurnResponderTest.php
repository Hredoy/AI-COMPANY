<?php

namespace Tests\Feature;

use App\Models\Department;
use App\Models\Employee;
use App\Services\Chat\EmployeeResponder;
use App\Services\Chat\WorkerTurnResponder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\Request as HttpRequest;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class WorkerTurnResponderTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        config(['agents.internal_key' => 'test-key', 'agents.worker_manager_url' => 'http://worker.test', 'chat.responder' => 'worker', 'chat.turn_timeout_seconds' => 90]);
    }

    private function dana(): Employee
    {
        $d = Department::firstOrCreate(['key' => 'engineering'], ['name' => 'Engineering']);

        return Employee::firstOrCreate(['employee_id' => 'BE-001'], ['name' => 'Dana', 'role' => 'Backend Developer', 'department_id' => $d->id, 'status' => 'active']);
    }

    private function ask(string $kind = 'chat')
    {
        return app(WorkerTurnResponder::class)->reply($this->dana(), 'You are Dana.', [['role' => 'user', 'content' => 'Status?']], $kind);
    }

    public function test_the_default_binding_uses_the_worker_responder_when_not_scripted(): void
    {
        $this->assertInstanceOf(WorkerTurnResponder::class, app(EmployeeResponder::class));
        config(['chat.responder' => 'scripted']);
        $this->assertNotInstanceOf(WorkerTurnResponder::class, app(EmployeeResponder::class));
    }

    public function test_worker_turn_responder_posts_system_and_messages_and_marks_source_model(): void
    {
        Http::fake(['worker.test/*' => Http::response(['text' => 'Working on the login fix.', 'cents' => 4, 'simulated' => false, 'profile' => 'omniroute-claude'], 200)]);
        $r = $this->ask('meeting');
        $this->assertTrue($r->ok());
        $this->assertSame('Working on the login fix.', $r->text);
        $this->assertSame('model', $r->source);
        $this->assertSame(4, $r->cents);
        Http::assertSent(function (HttpRequest $req) {
            $b = $req->data();

            return $req->url() === 'http://worker.test/turns' && $req->hasHeader('X-Internal-Key', 'test-key')
                && $b['employee_id'] === 'BE-001' && $b['system'] === 'You are Dana.' && $b['kind'] === 'meeting'
                && $b['messages'] === [['role' => 'user', 'content' => 'Status?']] && $b['timeout_ms'] === 90000;
        });
    }

    public function test_a_simulated_worker_answer_is_never_stored_as_model_output(): void
    {
        Http::fake(['worker.test/*' => Http::response(['text' => '[Simulated by the worker demo runner]', 'cents' => 0, 'simulated' => true, 'profile' => 'fake'], 200)]);
        $this->assertSame('simulated', $this->ask()->source);
    }

    public function test_worker_down_is_a_failed_reply(): void
    {
        Http::fake(['worker.test/*' => fn () => throw new ConnectionException('refused')]);
        $r = $this->ask();
        $this->assertFalse($r->ok());
        $this->assertSame('The worker-manager is not reachable.', $r->error);
    }

    public function test_runtime_failures_carry_a_human_reason(): void
    {
        $cases = [
            [503, ['error' => 'turn_failed', 'reason' => 'no_profile', 'message' => 'x'], 'No execution profile is free'],
            [504, ['error' => 'turn_failed', 'reason' => 'timeout', 'message' => 'x'], 'took too long'],
            [502, ['error' => 'turn_failed', 'reason' => 'auth', 'message' => 'x'], 'auth'],
            [422, ['error' => 'validation_failed', 'message' => 'Invalid "system".'], 'Invalid "system".'],
            [500, [], 'HTTP 500'],
        ];
        $current = [200, []];
        Http::fake(['worker.test/*' => function () use (&$current) {
            return Http::response($current[1], $current[0]);
        }]);
        foreach ($cases as [$status, $body, $needle]) {
            $current = [$status, $body];
            $r = $this->ask();
            $this->assertFalse($r->ok(), "status $status");
            $this->assertStringContainsString($needle, (string) $r->error, "status $status");
        }
    }

    public function test_an_empty_answer_is_a_failure_not_a_reply(): void
    {
        Http::fake(['worker.test/*' => Http::response(['text' => '   ', 'cents' => 0, 'simulated' => false, 'profile' => 'p'], 200)]);
        $this->assertFalse($this->ask()->ok());
    }

    public function test_no_key_or_url_refuses_before_sending(): void
    {
        Http::fake();
        config(['agents.internal_key' => '']);
        $this->assertFalse($this->ask()->ok());
        config(['agents.internal_key' => 'k', 'agents.worker_manager_url' => '']);
        $this->assertFalse($this->ask()->ok());
        Http::assertNothingSent();
    }
}
