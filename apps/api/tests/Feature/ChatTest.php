<?php

namespace Tests\Feature;

use App\Models\Department;
use App\Models\Employee;
use App\Models\EmployeePrompt;
use App\Models\User;
use App\Services\Chat\EmployeeResponder;
use App\Services\Chat\Reply;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class ChatTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        config(['chat.responder' => 'scripted']);
    }

    private function as(string $role): User
    {
        $u = User::factory()->create(['role' => $role]);
        $this->actingAs($u, 'sanctum');

        return $u;
    }

    private function emp(string $code = 'BE-001', string $status = 'active'): Employee
    {
        $d = Department::firstOrCreate(['key' => 'engineering'], ['name' => 'Engineering']);

        return Employee::create(['employee_id' => $code, 'name' => "Name $code", 'role' => 'Backend Developer', 'department_id' => $d->id, 'status' => $status]);
    }

    private function conversation(string $code = 'BE-001'): string
    {
        return $this->postJson("/api/v1/employees/$code/conversation")->assertSuccessful()->json('data.id');
    }

    private function say(string $cid, string $body)
    {
        return $this->postJson("/api/v1/conversations/$cid/messages", ['body' => $body]);
    }

    public function test_ceo_message_is_stored_and_employee_reply_is_stored_with_its_source(): void
    {
        $this->emp();
        $u = $this->as('ceo');
        $cid = $this->conversation();
        $r = $this->say($cid, 'What are you working on?')->assertCreated();
        $this->assertSame('ceo', $r->json('data.0.author_type'));
        $this->assertSame($u->id, $r->json('data.0.author_id'));
        $this->assertSame('human', $r->json('data.0.source'));
        $this->assertSame('employee', $r->json('data.1.author_type'));
        $this->assertSame('BE-001', $r->json('data.1.author_id'));
        $this->assertSame('ok', $r->json('data.1.status'));
        $msgs = $this->getJson("/api/v1/conversations/$cid/messages")->assertOk()->json('data');
        $this->assertCount(2, $msgs);
        $this->assertSame([1, 2], array_column($msgs, 'seq'));
    }

    public function test_scripted_replies_are_always_marked_simulated(): void
    {
        $this->emp();
        $this->as('ceo');
        $cid = $this->conversation();
        $reply = $this->say($cid, 'hello')->json('data.1');
        $this->assertSame('simulated', $reply['source']);
        $this->assertStringContainsString('Simulated', $reply['body']);
    }

    public function test_responder_failure_stores_a_failed_message_and_returns_it_without_a_5xx(): void
    {
        $this->emp();
        $this->app->instance(EmployeeResponder::class, new class implements EmployeeResponder {
            public function reply(Employee $e, string $system, array $messages, string $kind, array $ctx = []): Reply
            {
                return Reply::failed('The runtime is not reachable.');
            }
        });
        $this->as('ceo');
        $cid = $this->conversation();
        $r = $this->say($cid, 'hello')->assertCreated();
        $this->assertSame('failed', $r->json('data.1.status'));
        $this->assertSame('The runtime is not reachable.', $r->json('data.1.error'));
        $this->assertSame('', $r->json('data.1.body'));
        // a thrown exception is also contained
        $this->app->instance(EmployeeResponder::class, new class implements EmployeeResponder {
            public function reply(Employee $e, string $system, array $messages, string $kind, array $ctx = []): Reply
            {
                throw new \RuntimeException('boom');
            }
        });
        $r2 = $this->say($cid, 'again')->assertCreated();
        $this->assertSame('failed', $r2->json('data.1.status'));
        $this->assertCount(4, $this->getJson("/api/v1/conversations/$cid/messages")->json('data'));
    }

    public function test_inactive_employee_cannot_be_chatted_with(): void
    {
        $this->emp('BE-009', 'inactive');
        $this->as('ceo');
        $this->postJson('/api/v1/employees/BE-009/conversation')->assertStatus(422);
        $this->postJson('/api/v1/employees/NOPE-001/conversation')->assertStatus(404);
        $this->assertDatabaseCount('conversations', 0);
    }

    public function test_inactive_after_the_conversation_exists_refuses_new_messages(): void
    {
        $e = $this->emp();
        $this->as('ceo');
        $cid = $this->conversation();
        $e->update(['status' => 'inactive']);
        $this->say($cid, 'hi')->assertStatus(422);
        $this->assertDatabaseCount('conversation_messages', 0);
    }

    public function test_viewer_can_read_but_not_post(): void
    {
        $this->emp();
        $this->as('ceo');
        $cid = $this->conversation();
        $this->say($cid, 'hello')->assertCreated();
        $this->as('viewer');
        $this->say($cid, 'sneaky')->assertStatus(403);
        $this->postJson('/api/v1/employees/BE-001/conversation')->assertStatus(403);
        $this->assertCount(2, $this->getJson("/api/v1/conversations/$cid/messages")->assertOk()->json('data'));
        $this->assertCount(1, $this->getJson('/api/v1/conversations')->assertOk()->json('data'));
    }

    public function test_messages_are_ordered_by_seq_and_empty_body_is_422(): void
    {
        $this->emp();
        $this->as('manager');
        $cid = $this->conversation();
        $this->say($cid, '')->assertStatus(422);
        $this->say($cid, str_repeat('x', 8001))->assertStatus(422);
        $this->say($cid, 'one')->assertCreated();
        $this->say($cid, 'two')->assertCreated();
        $this->assertSame([1, 2, 3, 4], array_column($this->getJson("/api/v1/conversations/$cid/messages")->json('data'), 'seq'));
    }

    public function test_get_or_create_conversation_is_idempotent(): void
    {
        $this->emp();
        $this->as('ceo');
        $a = $this->conversation();
        $b = $this->conversation();
        $this->assertSame($a, $b);
        $this->assertDatabaseCount('conversations', 1);
        $this->postJson('/api/v1/employees/BE-001/conversation')->assertOk()->assertJsonPath('data.employee', 'BE-001');
    }

    public function test_unknown_ids_are_404(): void
    {
        $this->as('ceo');
        $this->getJson('/api/v1/conversations/not-a-uuid/messages')->assertStatus(404);
        $this->getJson('/api/v1/conversations/00000000-0000-0000-0000-000000000000/messages')->assertStatus(404);
        $this->say('00000000-0000-0000-0000-000000000000', 'x')->assertStatus(404);
    }

    public function test_reply_uses_the_approved_employee_prompt_as_system_text_and_the_history(): void
    {
        $e = $this->emp();
        EmployeePrompt::create(['employee_id' => $e->id, 'version' => 1, 'prompt' => 'OLD PROMPT', 'status' => 'superseded']);
        EmployeePrompt::create(['employee_id' => $e->id, 'version' => 2, 'prompt' => 'You are a careful backend engineer.', 'status' => 'approved']);
        EmployeePrompt::create(['employee_id' => $e->id, 'version' => 3, 'prompt' => 'PROPOSED ONLY', 'status' => 'proposed']);
        $seen = new \stdClass();
        $this->app->instance(EmployeeResponder::class, new class($seen) implements EmployeeResponder {
            public function __construct(private \stdClass $seen)
            {
            }

            public function reply(Employee $e, string $system, array $messages, string $kind, array $ctx = []): Reply
            {
                $this->seen->system = $system;
                $this->seen->messages = $messages;
                $this->seen->kind = $kind;

                return new Reply('Fine.', 'model', 3);
            }
        });
        $this->as('ceo');
        $cid = $this->conversation();
        $this->say($cid, 'first')->assertCreated();
        $r = $this->say($cid, 'second')->assertCreated();
        $this->assertStringContainsString('You are a careful backend engineer.', $seen->system);
        $this->assertStringNotContainsString('PROPOSED ONLY', $seen->system);
        $this->assertStringNotContainsString('OLD PROMPT', $seen->system);
        $this->assertSame('chat', $seen->kind);
        $this->assertSame([['role' => 'user', 'content' => 'first'], ['role' => 'assistant', 'content' => 'Fine.'], ['role' => 'user', 'content' => 'second']], $seen->messages);
        $this->assertSame('model', $r->json('data.1.source'));
        $this->assertSame(3, $r->json('data.1.cost_cents'));
    }
}
