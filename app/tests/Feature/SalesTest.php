<?php

namespace Tests\Feature;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class SalesTest extends TestCase
{
    use RefreshDatabase;

    private function answer(array $output): array
    {
        $job = $this->runner('claim')->assertOk()->json();
        $this->runner("w/{$job['workspace']}/runs/{$job['id']}/finish", ['ok' => true, 'output' => json_encode($output)])->assertOk();

        return $job;
    }

    private function team(string $request): array
    {
        $task = $this->postJson('/api/chat', ['text' => $request])->json('id');
        $this->answer(['display_text' => 'ok']);
        $this->postJson("/api/tasks/$task/team", ['lead' => 'sales'])->assertCreated();
        $plan = $this->answer(['summary' => 's', 'steps' => [['title' => 'Draft', 'role' => 'sales development', 'instruction' => 'i']]]);
        $step = $this->answer(['result' => 'draft', 'actions' => []]);
        $this->answer(['display_text' => 'Here is the draft', 'passed' => true, 'problems' => '', 'actions' => []]);

        return [$plan, $step, collect($this->getJson('/api/state')->json('tasks'))->firstWhere('id', $task)['status']];
    }

    public function test_the_sales_director_uses_only_sales_specialists(): void
    {
        $this->actingAs($this->owner());
        [$plan, $step, $status] = $this->team('Write a follow-up to a clinic that went quiet 2 weeks ago');

        $this->assertSame(['sales development', 'sales engineer'], $plan['schema']['properties']['steps']['items']['properties']['role']['enum']);
        $this->assertStringContainsString('Never invent a price', $step['prompt']);
        $this->assertSame('done', $status);
    }

    public function test_a_quote_with_several_parts_needs_a_calculated_total(): void
    {
        $this->actingAs($this->owner());
        [, , $status] = $this->team('Quote a clinic: price 20000 for setup and 3000 monthly, give the total');

        $this->assertSame('needs_info', $status);
    }
}
