<?php

namespace Tests\Feature;

use App\Models\MemoryRecord;
use App\Models\Project;
use App\Models\User;
use App\Services\Memory\LinkGraph;
use App\Services\Memory\MemoryService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class MemoryGraphTest extends TestCase
{
    use RefreshDatabase;

    private string $root;

    protected function setUp(): void
    {
        parent::setUp();
        $this->root = sys_get_temp_dir().DIRECTORY_SEPARATOR.'vault-graph-'.uniqid();
        config(['memory.vault_path' => $this->root, 'memory.sync_ttl_seconds' => 0]);
    }

    protected function tearDown(): void
    {
        $this->rm($this->root);
        parent::tearDown();
    }

    private function rm(string $d): void
    {
        if (is_file($d)) {
            @unlink($d);

            return;
        }
        if (! is_dir($d)) {
            return;
        }
        foreach (scandir($d) as $f) {
            if ($f !== '.' && $f !== '..') {
                $this->rm("$d/$f");
            }
        }
        @rmdir($d);
    }

    private function note(string $title, string $body): MemoryRecord
    {
        $p = Project::firstOrCreate(['key' => 'alpha'], ['name' => 'alpha']);
        $n = app(MemoryService::class)->capture([
            'kind' => 'lesson', 'scope' => 'project', 'project_id' => $p->id, 'title' => $title, 'body' => $body,
        ]);
        $this->assertNotNull($n);

        return $n;
    }

    public function test_extract_finds_plain_aliased_and_heading_links_and_ignores_code(): void
    {
        $text = "See [[Cache rules]] and [[Deploy checklist|the list]] and [[Cache rules#Purge]].\n"
            ."`[[inline code]]`\n```\n[[fenced]]\n```\n![[embedded image.png]] [[ ]] [[a\nb]]";

        $this->assertSame(['Cache rules', 'Deploy checklist', 'Cache rules'], LinkGraph::extract($text));
    }

    public function test_graph_resolves_links_by_title_ignoring_case_and_reports_unresolved(): void
    {
        $a = $this->note('Cache rules', 'Purge after deploy. See [[deploy CHECKLIST]] and [[Nothing here]].');
        $b = $this->note('Deploy checklist', 'Back to [[Cache rules|cache]]. Self link [[Deploy checklist]].');
        $c = $this->note('Lonely', 'No links at all.');
        $this->actingAs(User::factory()->create(['role' => 'ceo']), 'sanctum');

        $r = $this->getJson('/api/v1/memory/graph')->assertOk();

        $this->assertEqualsCanonicalizing([$a->id, $b->id, $c->id], array_column($r->json('nodes'), 'id'));
        $edges = collect($r->json('edges'))->map(fn ($e) => $e['from'].'>'.$e['to'])->sort()->values()->all();
        $this->assertSame(collect([$a->id.'>'.$b->id, $b->id.'>'.$a->id])->sort()->values()->all(), $edges);
        $this->assertSame(['Nothing here'], $r->json('unresolved.'.$a->id));
        $lonely = collect($r->json('nodes'))->firstWhere('id', $c->id);
        $this->assertSame(0, $lonely['links']);
        $this->assertArrayNotHasKey('body', $lonely);
    }

    public function test_graph_requires_login_and_hides_rejected_notes(): void
    {
        $this->getJson('/api/v1/memory/graph')->assertStatus(401);

        $a = $this->note('Kept', 'See [[Gone]].');
        $g = $this->note('Gone', 'Bye.');
        $g->update(['status' => 'rejected']);
        $this->actingAs(User::factory()->create(['role' => 'viewer']), 'sanctum');

        $r = $this->getJson('/api/v1/memory/graph')->assertOk();
        $this->assertSame([$a->id], array_column($r->json('nodes'), 'id'));
        $this->assertSame([], $r->json('edges'));
    }
}
