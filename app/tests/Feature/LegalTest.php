<?php

namespace Tests\Feature;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class LegalTest extends TestCase
{
    use RefreshDatabase;

    private function answer(array $output): array
    {
        $job = $this->runner('claim')->assertOk()->json();
        $this->runner("w/{$job['workspace']}/runs/{$job['id']}/finish", ['ok' => true, 'output' => json_encode($output)])->assertOk();

        return $job;
    }

    public function test_the_legal_team_uses_only_its_specialists_and_always_says_it_is_not_advice(): void
    {
        $this->actingAs($this->owner());
        $task = $this->postJson('/api/chat', ['text' => 'Check this clause: client may cancel any time without payment'])->json('id');
        $this->answer(['display_text' => 'ok']);
        $this->postJson("/api/tasks/$task/team", ['lead' => 'legal'])->assertCreated();
        $plan = $this->answer(['summary' => 's', 'steps' => [['title' => 'Read', 'role' => 'legal researcher', 'instruction' => 'i']]]);
        $step = $this->answer(['result' => 'risk', 'actions' => []]);
        $this->answer(['display_text' => 'One serious risk.', 'passed' => true, 'problems' => '', 'actions' => []]);

        $this->assertSame(['compliance researcher', 'legal researcher'], $plan['schema']['properties']['steps']['items']['properties']['role']['enum']);
        $this->assertStringContainsString('Never invent a law', $step['prompt']);
        $result = collect($this->getJson('/api/state')->json('tasks'))->firstWhere('id', $task)['result'];
        $this->assertStringContainsString('This is not legal advice', $result);
    }
}
