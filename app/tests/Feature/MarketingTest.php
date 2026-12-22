<?php

namespace Tests\Feature;

use App\Services\Context;
use App\Services\Tenant;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class MarketingTest extends TestCase
{
    use RefreshDatabase;

    private function answer(array $output): array
    {
        $job = $this->runner('claim')->assertOk()->json();
        $this->runner("w/{$job['workspace']}/runs/{$job['id']}/finish", ['ok' => true, 'output' => json_encode($output)])->assertOk();

        return $job;
    }

    public function test_the_cmo_uses_only_marketing_specialists_and_its_own_memory(): void
    {
        $user = $this->owner();
        $this->actingAs($user);
        $this->postJson('/api/memory', ['content' => 'Brand voice is plain and friendly', 'department' => 'marketing'])->assertCreated();
        $this->postJson('/api/memory', ['content' => 'Salon booking hourly rate is 25 dollars', 'department' => 'finance'])->assertCreated();

        $task = $this->postJson('/api/chat', ['text' => 'Write 2 posts about salon booking'])->json('id');
        $this->answer(['display_text' => 'ok']);
        $this->postJson("/api/tasks/$task/team", ['lead' => 'cmo'])->assertCreated();
        $plan = $this->answer(['summary' => 's', 'steps' => [['title' => 'Draft', 'role' => 'content writer', 'instruction' => 'i']]]);
        $step = $this->answer(['result' => 'two drafts', 'actions' => []]);
        $this->answer(['display_text' => 'Here are the drafts', 'passed' => true, 'problems' => '', 'actions' => []]);

        $this->assertSame(['content writer', 'designer', 'marketing strategist'], $plan['schema']['properties']['steps']['items']['properties']['role']['enum']);
        $this->assertStringContainsString('plain and friendly', $step['prompt']);
        $this->assertStringNotContainsString('25 dollars', $step['prompt']);
        $this->assertStringContainsString('Never invent clients', $step['prompt']);
        // Marketing numbers are not sums, so the finance calculation rule does not apply.
        $this->assertSame('done', collect($this->getJson('/api/state')->json('tasks'))->firstWhere('id', $task)['status']);
        Tenant::run($user->workspace_id, fn () => $this->assertStringNotContainsString('plain and friendly', Context::memory('voice', 'finance')));
    }
}
