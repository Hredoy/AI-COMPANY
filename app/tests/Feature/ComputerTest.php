<?php

namespace Tests\Feature;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class ComputerTest extends TestCase
{
    use RefreshDatabase;

    private const PNG = "\x89PNG\r\n\x1a\nfake";

    protected function setUp(): void
    {
        parent::setUp();
        config(['app.helper_token' => 'test-helper-token']);
        $this->actingAs($this->owner());
    }

    private function helper(string $path, array $data = [])
    {
        return $this->withToken('test-helper-token')->postJson("/helper/$path", $data);
    }

    private function screen(array $task)
    {
        return $this->helper("w/{$task['workspace']}/tasks/{$task['id']}/step",
            ['window' => 'Untitled - Notepad', 'width' => 800, 'height' => 600, 'image' => base64_encode(self::PNG)]);
    }

    public function test_a_task_goes_to_the_helper_and_each_step_carries_the_screenshot(): void
    {
        $this->postJson('/api/computer', ['goal' => 'Write hello in Notepad'])->assertCreated();
        $task = $this->helper('claim')->assertOk()->json();
        $this->helper('claim')->assertNoContent();

        $run = $this->screen($task)->assertCreated()->json('run');
        $this->screen($task)->assertStatus(409); // one step at a time
        $job = $this->runner('claim')->assertOk()->json();
        $this->assertSame(base64_encode(self::PNG), $job['image']);
        $this->assertSame('click', $job['schema']['properties']['action']['enum'][0]);
        $this->runner("w/{$job['workspace']}/runs/{$job['id']}/finish", ['ok' => true, 'output' => json_encode(
            ['action' => 'type', 'x' => null, 'y' => null, 'text' => 'hello', 'explanation' => 'Type it']
        )])->assertOk();

        $path = "w/{$task['workspace']}";
        $this->withToken('test-helper-token')->getJson("/helper/$path/steps/$run")->assertJsonPath('proposal.text', 'hello');
        $this->helper("$path/steps/$run/result", ['outcome' => 'done'])->assertOk();
        $this->screen($task)->assertCreated();
        $this->assertStringContainsString('=> done', $this->runner('claim')->json('prompt'));

        $this->helper("$path/tasks/{$task['id']}/end", ['status' => 'done', 'note' => 'Written'])->assertOk();
        $this->screen($task)->assertStatus(409);
        $this->assertSame('done', $this->getJson('/api/computer')->json('0.status'));
    }

    public function test_the_model_is_told_the_projects_and_direct_tools(): void
    {
        $this->postJson('/api/computer', ['goal' => 'open shop']);
        $task = $this->helper('claim')->json();
        $this->helper("w/{$task['workspace']}/tasks/{$task['id']}/step", ['window' => 'x', 'width' => 8, 'height' => 8,
            'image' => base64_encode(self::PNG), 'projects' => ['shop', 'billing']])->assertCreated();
        $job = $this->runner('claim')->json();
        $this->assertStringContainsString('project is one of: shop, billing', $job['prompt']);
        $this->assertContains('open_project', $job['schema']['properties']['action']['enum']);
    }

    public function test_the_kill_switch_a_web_stop_and_a_wrong_token_hold_the_helper(): void
    {
        $this->postJson('/api/computer', ['goal' => 'x']);
        $this->withToken('test-runner-token')->postJson('/helper/claim')->assertUnauthorized();
        $this->postJson('/api/kill', ['on' => true]);
        $this->helper('claim')->assertNoContent();
        $this->postJson('/api/computer', ['goal' => 'y'])->assertStatus(423);
        $this->postJson('/api/kill', ['on' => false]);

        $task = $this->helper('claim')->json();
        $this->postJson("/api/computer/{$task['id']}/stop")->assertOk();
        $this->screen($task)->assertStatus(409);
    }

    public function test_payel_knows_about_the_helper_and_reports_the_result_once(): void
    {
        $this->assertFalse($this->getJson('/api/state')->json('helper_online'));
        $this->helper('ping')->assertNoContent();
        $this->assertTrue($this->getJson('/api/state')->json('helper_online'));

        $this->postJson('/api/chat', ['text' => 'open explorer']);
        $job = $this->runner('claim')->json();
        $this->assertStringContainsString('It is running now.', $job['prompt']);
        $this->runner("w/{$job['workspace']}/runs/{$job['id']}/finish", ['ok' => true, 'output' => json_encode([
            'display_text' => 'Sent to the helper.', 'actions' => [['type' => 'computer_task', 'content' => 'পিসিতে ফাইল ম্যানেজার খোলো', 'reason' => 'asked']],
        ], JSON_UNESCAPED_UNICODE)])->assertOk();

        $task = $this->helper('claim')->assertOk()->json();
        $end = fn () => $this->helper("w/{$task['workspace']}/tasks/{$task['id']}/end", ['status' => 'done', 'note' => 'খোলা হয়েছে'])->assertOk();
        $end();
        $end();
        $reports = array_filter(array_column($this->getJson('/api/state')->json('messages'), 'text'), fn ($t) => str_contains($t, 'খোলা হয়েছে'));
        $this->assertSame(['পিসির কাজটা শেষ হয়েছে। খোলা হয়েছে'], array_values($reports));
    }

    public function test_only_a_chat_turn_can_queue_pc_work_and_long_tasks_are_refused(): void
    {
        $this->postJson('/api/computer', ['goal' => str_repeat('a', 601)])->assertUnprocessable();

        $task = $this->postJson('/api/chat', ['text' => 'plan it'])->json('id');
        $finish = function (array $output) {
            $job = $this->runner('claim')->assertOk()->json();
            $this->runner("w/{$job['workspace']}/runs/{$job['id']}/finish", ['ok' => true, 'output' => json_encode($output)])->assertOk();
        };
        $finish(['display_text' => 'ok']);
        $this->postJson("/api/tasks/$task/team", ['lead' => 'cto'])->assertCreated();
        $finish(['summary' => 's', 'steps' => [['title' => 't', 'role' => 'researcher', 'instruction' => 'i']]]);
        $finish(['result' => 'r', 'actions' => [['type' => 'computer_task', 'content' => 'open explorer', 'reason' => 'x']]]);

        $this->helper('claim')->assertNoContent();
        $this->assertSame('refused', collect($this->getJson('/api/state')->json('actions'))->firstWhere('type', 'computer_task')['status']);
    }
}
