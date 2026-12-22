<?php

namespace Tests\Feature;

use App\Services\Team;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class TeamTest extends TestCase
{
    use RefreshDatabase;

    private int $task;

    protected function setUp(): void
    {
        parent::setUp();
        $this->actingAs($this->owner());
        $this->task = $this->postJson('/api/chat', ['text' => 'Build a booking form'])->json('id');
        $this->answer(['display_text' => 'ok', 'title' => 'Booking form']);
    }

    private function answer(array $output, bool $ok = true): array
    {
        $job = $this->runner('claim')->assertOk()->json();
        $this->runner("w/{$job['workspace']}/runs/{$job['id']}/finish", ['ok' => $ok, 'output' => json_encode($output)])->assertOk();

        return $job;
    }

    private function tasks(): array
    {
        return collect($this->getJson('/api/state')->json('tasks'))->sortBy('id')->values()->all();
    }

    private function plan(int $steps): array
    {
        $this->postJson("/api/tasks/{$this->task}/team", ['lead' => 'cto'])->assertCreated();

        return $this->answer(['summary' => 's', 'steps' => array_map(
            fn ($i) => ['title' => "Step $i", 'role' => 'backend engineer', 'instruction' => 'do it'], range(1, $steps)
        )]);
    }

    public function test_the_lead_plans_specialists_work_in_order_and_the_lead_checks(): void
    {
        $job = $this->plan(2);
        $this->assertStringContainsString('This skill grants no extra permissions', $job['prompt']);

        $first = $this->answer(['result' => 'first output', 'actions' => []]);
        $this->assertStringContainsString('You are the backend engineer. Your step: Step 1', $first['prompt']);
        $second = $this->answer(['result' => 'second output', 'actions' => []]);
        $this->assertStringContainsString('first output', $second['prompt']);
        $review = $this->answer(['display_text' => 'Finished', 'passed' => true, 'problems' => '', 'actions' => []]);
        $this->assertStringContainsString('second output', $review['prompt']);

        $this->assertSame(['done', 'done', 'done'], array_column($this->tasks(), 'status'));
        $this->runner('claim')->assertNoContent();
    }

    public function test_no_single_run_inside_a_working_team_and_a_failed_review_is_not_reused(): void
    {
        $this->plan(1);
        $profile = $this->getJson('/api/state')->json('profiles.0.id');
        $this->postJson("/api/tasks/{$this->task}/run", ['profile_id' => $profile])->assertStatus(409);
        $this->postJson("/api/tasks/{$this->tasks()[1]['id']}/run", ['profile_id' => $profile])->assertStatus(409);

        $this->answer(['result' => "bad\0 byte", 'actions' => []]);
        $this->answer(['display_text' => 'x', 'passed' => false, 'problems' => 'missing', 'actions' => []]);
        $this->assertSame('bad byte', $this->tasks()[1]['result']);
        $this->assertNotSame($this->task, $this->postJson('/api/chat', ['text' => 'something else'])->json('id'));
    }

    public function test_a_plan_is_cut_to_the_step_limit_and_a_team_starts_once(): void
    {
        $this->plan(20);
        $this->assertCount(1 + Team::MAX_SUBTASKS, $this->tasks());
        $this->postJson("/api/tasks/{$this->task}/team", ['lead' => 'coo'])->assertStatus(409);
        $this->postJson("/api/tasks/{$this->tasks()[1]['id']}/team", ['lead' => 'coo'])->assertNotFound();
    }

    public function test_a_failed_or_stopped_step_stops_the_team(): void
    {
        $this->plan(3);
        $this->answer([], false);
        $this->assertSame(['failed', 'failed', 'stopped', 'stopped'], array_column($this->tasks(), 'status'));
        $this->runner('claim')->assertNoContent();
    }

    public function test_stopping_a_queued_step_stops_the_team(): void
    {
        $this->plan(2);
        $run = $this->getJson('/api/state')->json('runs.0.id');
        $this->postJson("/api/runs/$run/stop")->assertOk();
        $this->assertSame(['stopped', 'stopped', 'stopped'], array_column($this->tasks(), 'status'));
        $this->runner('claim')->assertNoContent();
    }
}
