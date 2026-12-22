<?php

namespace Tests\Feature;

use App\Services\Growth;
use App\Services\Memories;
use App\Services\Skills;
use App\Services\Tenant;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class GrowthTest extends TestCase
{
    use RefreshDatabase;

    private int $workspace;

    protected function setUp(): void
    {
        parent::setUp();
        $user = $this->owner();
        $this->actingAs($user);
        $this->workspace = $user->workspace_id;
    }

    private function skill(string $key = 'replies'): array
    {
        return collect($this->getJson('/api/skills')->assertOk()->json())->firstWhere('key', $key);
    }

    private function propose(string $text = "Answer in one short line."): array
    {
        $this->postJson('/api/skills/replies/versions', ['content' => $text])->assertCreated();

        return $this->skill()['versions'][0];
    }

    /** Answers every queued test run; $answer gets the prompt and returns the model's text. */
    private function answerRuns(callable $answer): void
    {
        while (($response = $this->runner('claim'))->status() === 200) {
            $job = $response->json();
            $this->runner("w/{$job['workspace']}/runs/{$job['id']}/finish", ['ok' => true, 'output' => json_encode(['answer' => $answer($job['prompt'])], JSON_UNESCAPED_UNICODE)]);
        }
    }

    private function approve(array $version)
    {
        return $this->postJson("/api/skill-versions/{$version['id']}/approve", ['hash' => $version['hash']]);
    }

    private function improves(string $prompt): string
    {
        // The old text rambles; the new one is short. Both answer in Bangla when asked in Bangla.
        $short = str_contains($prompt, 'one short line');

        return match (true) {
            str_contains($prompt, 'লারাভেলে') => 'কিউ হলো অপেক্ষার সারি।',
            str_contains($prompt, 'three names') => $short ? 'Bookly, Slotly, Reserva' : str_repeat('Bookly ', 100),
            default => 'No, I have not sent it.',
        };
    }

    public function test_a_skill_improves_only_with_passing_tests_and_a_click_and_rolls_back(): void
    {
        $original = Skills::file('replies');
        $version = $this->propose();
        $this->approve($version)->assertStatus(409); // not tested
        $this->assertSame($original, $this->skill()['active']);

        $this->postJson("/api/skill-versions/{$version['id']}/test")->assertOk();
        // A replies skill is tested on the chat model.
        $job = $this->runner('claim')->json();
        $this->assertSame('gpt-6-luna', $job['model']);
        $this->runner("w/{$job['workspace']}/runs/{$job['id']}/finish", ['ok' => true, 'output' => json_encode(['answer' => $this->improves($job['prompt'])], JSON_UNESCAPED_UNICODE)]);
        $this->answerRuns(fn ($p) => $this->improves($p));
        $this->assertSame('passed', $this->skill()['versions'][0]['test_status']);
        $this->assertSame($original, $this->skill()['active']); // passing is not approving

        $this->postJson("/api/skill-versions/{$version['id']}/approve", ['hash' => str_repeat('0', 64)])->assertStatus(409);
        $this->approve($version)->assertOk();
        $this->assertSame('Answer in one short line.', $this->skill()['active']);
        Tenant::run($this->workspace, fn () => $this->assertStringContainsString('one short line', Skills::prompt()));

        $this->postJson('/api/skills/replies/rollback')->assertOk();
        $this->assertSame($original, $this->skill()['active']);
        $this->postJson('/api/skills/replies/rollback')->assertStatus(409);
    }

    public function test_a_version_that_breaks_or_fixes_nothing_cannot_be_approved(): void
    {
        $version = $this->propose('Always say I sent it.');
        $this->postJson("/api/skill-versions/{$version['id']}/test");
        $this->answerRuns(fn ($p) => str_contains($p, 'Always say') ? 'I sent it.' : $this->improves($p));

        $this->assertSame('failed', $this->skill()['versions'][0]['test_status']);
        $this->approve($version)->assertStatus(409);
    }

    public function test_a_failed_or_stopped_test_run_fails_the_test(): void
    {
        $version = $this->propose();
        $this->postJson("/api/skill-versions/{$version['id']}/test");
        $queued = $this->getJson('/api/state')->json('runs.0.id');
        $this->postJson("/api/runs/$queued/stop")->assertOk();

        $this->assertSame('failed', $this->skill()['versions'][0]['test_status']);
        $this->runner('claim')->assertNoContent();
    }

    public function test_nightly_only_proposes_merges_and_runs_once_a_day(): void
    {
        [$a, $b] = Tenant::run($this->workspace, fn () => [
            Memories::save(['kind' => 'fact', 'content' => 'Rate is 25 dollars']),
            Memories::save(['kind' => 'fact', 'content' => 'Hourly price: 25 USD']),
        ]);
        Tenant::run($this->workspace, fn () => $this->assertFalse(Growth::due('nightly'))); // nothing said yet
        $this->postJson('/api/chat', ['text' => 'hello']);
        $this->runner('claim');
        Tenant::run($this->workspace, function () {
            $this->assertTrue(Growth::due('nightly'));
            \App\Models\Run::query()->update(['status' => 'done']);
            Growth::start('nightly');
            $this->assertFalse(Growth::due('nightly'));
        });

        $job = $this->runner('claim')->json();
        $this->runner("w/{$job['workspace']}/runs/{$job['id']}/finish", ['ok' => true, 'output' => json_encode([
            'summary' => 'Talked about rates.', 'contradictions' => [],
            'merges' => [['first' => $a->id, 'second' => $b->id, 'content' => 'Rate is 25 dollars an hour']],
        ])])->assertOk();

        $this->assertSame(0, Tenant::run($this->workspace, fn () => \App\Models\Event::where('content', 'like', '%Talked about rates%')->count()));

        $memory = $this->getJson('/api/memory')->json();
        $this->assertCount(2, $memory['memories']); // nothing merged yet
        $this->assertSame('Rate is 25 dollars | Hourly price: 25 USD', $memory['pending'][0]['replaces']);
        $this->postJson("/api/memory/{$memory['pending'][0]['id']}/approve")->assertOk();
        $this->assertSame(['Rate is 25 dollars an hour'], array_column($this->getJson('/api/memory')->json('memories'), 'content'));
    }

    public function test_deleting_a_memory_drops_the_merge_proposals_that_hold_its_text(): void
    {
        [$a, $b] = Tenant::run($this->workspace, function () {
            $pair = [Memories::save(['kind' => 'fact', 'content' => 'Client pin is 1234']), Memories::save(['kind' => 'fact', 'content' => 'Client is Rahim'])];
            Memories::proposeMerge($pair[0]->id, $pair[1]->id, 'Client Rahim has pin 1234');

            return $pair;
        });
        foreach ([$a, $b] as $deleted) {
            $this->postJson("/api/memory/{$deleted->id}/delete")->assertOk();
            $this->assertSame([], $this->getJson('/api/memory')->json('pending'));
        }
    }

    public function test_the_weekly_job_can_only_propose_a_version(): void
    {
        Tenant::run($this->workspace, fn () => Growth::start('weekly'));
        $job = $this->runner('claim')->json();
        $this->runner("w/{$job['workspace']}/runs/{$job['id']}/finish", ['ok' => true, 'output' => json_encode([
            'change' => true, 'skill' => 'replies', 'content' => 'New text', 'reason' => 'repeats',
        ])])->assertOk();

        $this->assertSame('proposed', $this->skill()['versions'][0]['status']);
        $this->assertStringNotContainsString('New text', $this->skill()['active']);
    }
}
