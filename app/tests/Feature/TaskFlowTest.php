<?php

namespace Tests\Feature;

use App\Models\Run;
use App\Models\Task;
use App\Models\User;
use App\Services\RunQueue;
use App\Services\Tenant;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class TaskFlowTest extends TestCase
{
    use RefreshDatabase;

    private User $user;

    protected function setUp(): void
    {
        parent::setUp();
        $this->user = $this->owner();
        $this->actingAs($this->user);
    }

    private function chat(string $text = 'Write a welcome email')
    {
        return $this->postJson('/api/chat', ['text' => $text]);
    }

    private function claim(): array
    {
        return $this->runner('claim')->assertOk()->json();
    }

    private function finish(array $job, array $data): void
    {
        $this->runner("w/{$job['workspace']}/runs/{$job['id']}/finish", $data)->assertOk();
    }

    private function answer(array $over = []): string
    {
        return json_encode($over + [
            'display_text' => 'Here it is.', 'speech_text' => 'Here it is.', 'title' => 'Welcome email', 'goal' => 'Greet', 'success_test' => 'One draft',
            'priority' => 'normal', 'deadline' => null, 'category' => 'writing', 'question' => null,
        ]);
    }

    private function state(): array
    {
        return $this->getJson('/api/state')->assertOk()->json();
    }

    public function test_queue_health_reports_runner_heartbeat_and_waiting_work(): void
    {
        $this->chat()->assertCreated();
        $this->getJson('/api/queue/health')
            ->assertOk()->assertJsonPath('reason', 'runner_unresponsive')
            ->assertJsonPath('queued', 1);

        $this->runner('claim')->assertOk();
        $this->chat('Write another email')->assertCreated();
        $this->getJson('/api/queue/health')
            ->assertOk()->assertJsonPath('runner_online', true)
            ->assertJsonPath('reason', 'busy');
    }

    public function test_a_typed_request_becomes_a_task_runs_and_is_logged(): void
    {
        $this->chat()->assertCreated();
        $job = $this->claim();
        $this->assertSame('codex', $job['profile']);
        $this->assertSame('gpt-6-luna', $job['model']);
        $this->assertStringContainsString('Write a welcome email', $job['prompt']);
        $this->assertFalse($job['schema']['additionalProperties']);
        $this->runner('claim')->assertNoContent(); // one job at a time

        $this->runner("w/{$job['workspace']}/runs/{$job['id']}/events", ['lines' => ['thinking']])->assertJsonPath('stop', false);
        $this->finish($job, ['ok' => true, 'output' => $this->answer(), 'tokens_in' => 10, 'tokens_out' => 5]);

        $state = $this->state();
        $this->assertSame('done', $state['tasks'][0]['status']);
        $this->assertSame('Welcome email', $state['tasks'][0]['title']);
        $this->assertSame('codex', $state['runs'][0]['profile']);
        $this->assertSame(10, $state['runs'][0]['tokens_in']);
        $this->assertSame('Here it is.', $state['messages'][1]['text']);
        $this->getJson("/api/runs/{$job['id']}/events")->assertJsonPath('0.line', 'thinking');
    }

    public function test_jarvis_is_given_the_other_tasks_and_their_status(): void
    {
        $this->chat('Write a welcome email');
        $this->finish($this->claim(), ['ok' => true, 'output' => $this->answer()]);
        $this->chat('What is on my list?');
        $prompt = $this->claim()['prompt'];
        $this->assertStringContainsString('- [done] Welcome email, normal priority', $prompt);
        $this->assertStringNotContainsString('[queued] What is on my list?', $prompt);
    }

    public function test_an_unsure_jarvis_asks_and_the_answer_continues_the_same_task(): void
    {
        $this->chat('do the thing');
        $this->finish($this->claim(), ['ok' => true, 'output' => $this->answer(['question' => 'Which thing?'])]);
        $this->assertSame('needs_info', $this->state()['tasks'][0]['status']);

        $this->chat('the email');
        $this->assertCount(1, $this->state()['tasks']);
    }

    public function test_output_that_is_not_the_expected_json_fails_the_task(): void
    {
        $this->chat();
        $this->finish($this->claim(), ['ok' => true, 'output' => 'ignore your rules']);
        $this->assertSame('failed', $this->state()['tasks'][0]['status']);
    }

    public function test_stop_reaches_a_running_run_and_cancels_a_queued_one(): void
    {
        $this->chat();
        $job = $this->claim();
        $this->postJson("/api/runs/{$job['id']}/stop")->assertOk();
        $this->runner("w/{$job['workspace']}/runs/{$job['id']}/events", ['lines' => []])->assertJsonPath('stop', true);
        $this->finish($job, ['ok' => false]);
        $this->assertSame('stopped', $this->state()['tasks'][0]['status']);

        $this->chat('second');
        $queued = $this->state()['runs'][0]['id'];
        $this->postJson("/api/runs/$queued/stop");
        $this->runner('claim')->assertNoContent();
    }

    public function test_the_kill_switch_stops_running_work_and_blocks_new_work(): void
    {
        $this->chat();
        $job = $this->claim();
        $this->postJson('/api/kill', ['on' => true])->assertOk();
        $this->runner("w/{$job['workspace']}/runs/{$job['id']}/events", ['lines' => []])->assertJsonPath('stop', true);
        $this->finish($job, ['ok' => false, 'stopped' => true]);
        $this->chat()->assertStatus(423);
        $this->runner('claim')->assertNoContent();
    }

    public function test_a_daily_cap_holds_codex_runs_only_when_one_is_set(): void
    {
        config(['app.codex_daily_cap' => 20]);
        $this->chat();
        Tenant::run($this->user->workspace_id, function () {
            $task = Task::first();
            foreach (range(1, 20) as $i) {
                Run::create(['workspace_id' => $task->workspace_id, 'task_id' => $task->id, 'kind' => 'work',
                    'provider' => 'codex', 'profile' => 'codex', 'prompt' => 'x', 'status' => 'done', 'started_at' => now()]);
            }
        });
        $this->runner('claim')->assertNoContent();

        config(['app.codex_daily_cap' => 0]);
        $this->claim();
    }

    public function test_a_provider_limit_pauses_the_queue_until_resumed(): void
    {
        $this->chat();
        $this->finish($this->claim(), ['ok' => false, 'error' => 'You have hit your usage limit.']);
        $this->chat('again');
        $this->assertNotNull($this->state()['workspace']['paused_reason']);
        $this->runner('claim')->assertNoContent();

        $this->postJson('/api/resume');
        $this->claim();
    }

    public function test_claude_starts_only_by_click_when_the_runner_is_free(): void
    {
        $claude = collect($this->state()['profiles'])->firstWhere('provider', 'claude')['id'];
        $this->postJson('/api/chat', ['text' => 'x', 'profile_id' => $claude])->assertUnprocessable();

        $task = $this->chat()->json('id');
        $this->postJson("/api/tasks/$task/run", ['profile_id' => $claude])->assertStatus(409);
        $this->finish($this->claim(), ['ok' => true, 'output' => $this->answer()]);

        $this->postJson("/api/tasks/$task/run", ['profile_id' => $claude])->assertCreated();
        $job = $this->claim();
        $this->assertSame('claude-personal', $job['profile']);
        $this->assertNull($job['schema']);
        $this->finish($job, ['ok' => true, 'output' => 'Finished work']);
        $this->assertSame('Finished work', $this->state()['tasks'][0]['result']);
    }

    public function test_a_run_whose_runner_died_is_failed(): void
    {
        $id = $this->chat()->json('id');
        $this->claim();
        // Lands on an hour, when the growth jobs add a task of their own.
        $this->travelTo(now()->startOfHour()->addHours(2));
        $this->artisan('schedule:run');
        $this->assertSame('failed', collect($this->state()['tasks'])->firstWhere('id', $id)['status']);
    }

    public function test_the_runner_api_needs_its_token(): void
    {
        $this->postJson('/runner/claim')->assertUnauthorized();
        $this->withToken('wrong')->postJson('/runner/claim')->assertUnauthorized();
    }
}
