<?php

namespace Tests\Feature;

use App\Services\Context;
use App\Services\Sandbox;
use App\Services\Tenant;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class FinanceTest extends TestCase
{
    use RefreshDatabase;

    private int $workspace;

    protected function setUp(): void
    {
        parent::setUp();
        $user = $this->owner();
        $this->actingAs($user);
        $this->workspace = $user->workspace_id;
        $this->app->instance(Sandbox::class, new class extends Sandbox
        {
            public function run(string $language, string $code): array
            {
                return [true, '2480'];
            }
        });
    }

    private function answer(array $output): array
    {
        $job = $this->runner('claim')->assertOk()->json();
        $this->runner("w/{$job['workspace']}/runs/{$job['id']}/finish", ['ok' => true, 'output' => json_encode($output)])->assertOk();

        return $job;
    }

    private function team(array $stepActions): array
    {
        $task = $this->postJson('/api/chat', ['text' => 'Invoice Rahim for 1200, 850 and 430 taka'])->json('id');
        $this->answer(['display_text' => 'ok']);
        $this->postJson("/api/tasks/$task/team", ['lead' => 'cfo'])->assertCreated();
        $plan = $this->answer(['summary' => 's', 'steps' => [
            ['title' => 'Total it', 'role' => 'bookkeeper', 'instruction' => 'i'],
            ['title' => 'Not ours', 'role' => 'backend engineer', 'instruction' => 'i'],
        ]]);
        $step = $this->answer(['result' => 'done', 'actions' => $stepActions]);
        $this->answer(['display_text' => 'Invoice total 2480', 'passed' => true, 'problems' => '', 'actions' => []]);

        return [$plan, $step, collect($this->getJson('/api/state')->json('tasks'))->firstWhere('id', $task),
            collect($this->getJson('/api/state')->json('tasks'))->where('parent_id', $task)->pluck('role')->all()];
    }

    public function test_the_cfo_uses_only_finance_specialists_and_needs_calculated_totals(): void
    {
        [$plan, $step, $task, $roles] = $this->team([['type' => 'run_code', 'language' => 'python', 'code' => 'print(1200+850+430)', 'reason' => 'total']]);
        $this->assertSame(['bookkeeper', 'finance analyst'], $plan['schema']['properties']['steps']['items']['properties']['role']['enum']);
        $this->assertStringContainsString('Never add up numbers yourself', $step['prompt']);
        $this->assertSame(['bookkeeper'], $roles);
        $this->assertSame('done', $task['status']);
    }

    public function test_totals_nobody_calculated_do_not_pass(): void
    {
        [, , $task] = $this->team([]);
        $this->assertSame('needs_info', $task['status']);
        $this->assertStringContainsString('not calculated by code', $task['result']);
    }

    public function test_finance_memory_stays_in_finance(): void
    {
        $this->postJson('/api/memory', ['content' => 'Hourly rate is 25 dollars', 'department' => 'finance'])->assertCreated();
        $this->postJson('/api/memory', ['content' => 'Office day is Sunday'])->assertCreated();
        $this->postJson('/api/memory', ['content' => 'Sign invoices as Accounts Desk', 'kind' => 'identity', 'department' => 'finance'])->assertCreated();

        Tenant::run($this->workspace, function () {
            $this->assertStringContainsString('25 dollars', Context::memory('rate', 'finance'));
            $this->assertStringContainsString('Accounts Desk', Context::memory('rate', 'finance'));
            foreach ([Context::memory('rate'), Context::memory('rate', 'marketing')] as $other) {
                $this->assertStringNotContainsString('25 dollars', $other);
                $this->assertStringNotContainsString('Accounts Desk', $other);
                $this->assertStringContainsString('Sunday', $other);
            }
        });
    }
}
