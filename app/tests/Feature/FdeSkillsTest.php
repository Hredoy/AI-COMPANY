<?php

namespace Tests\Feature;

use App\Services\Skills;
use App\Services\SkillTests;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class FdeSkillsTest extends TestCase
{
    use RefreshDatabase;

    public function test_specialists_receive_their_own_active_guidance(): void
    {
        $this->actingAs($this->owner());
        $prompt = Skills::prompt('integration engineer');
        $this->assertStringContainsString('FDE enterprise integration', $prompt);
        $this->assertStringContainsString('This skill grants no extra permissions', $prompt);
        $this->assertStringNotContainsString('FDE GTM and sales engineering', $prompt);

        foreach (Skills::KEYS as $key) {
            $this->assertNotEmpty(Skills::file($key));
            $this->assertNotEmpty(SkillTests::cases($key));
        }
    }

    public function test_fde_director_can_start_a_team(): void
    {
        $this->actingAs($this->owner());
        $task = $this->postJson('/api/chat', ['text' => 'Design a CRM integration'])->assertCreated()->json('id');
        $job = $this->runner('claim')->assertOk()->json();
        $this->runner("w/{$job['workspace']}/runs/{$job['id']}/finish", [
            'ok' => true, 'output' => json_encode(['display_text' => 'Ready to plan']),
        ])->assertOk();

        $this->postJson("/api/tasks/$task/team", ['lead' => 'fde'])->assertCreated();
        $plan = $this->runner('claim')->assertOk()->json();
        $this->assertStringContainsString('FDE Director', $plan['prompt']);
        $this->assertStringContainsString('FDE solution architecture', $plan['prompt']);
    }
}
