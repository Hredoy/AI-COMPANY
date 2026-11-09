<?php

namespace Tests\Feature;

use App\Models\Department;
use App\Models\Employee;
use App\Models\MemoryRecord;
use App\Models\Project;
use App\Models\ProjectMember;
use App\Services\Memory\MemoryIndexer;
use App\Services\Memory\MemoryRetriever;
use App\Services\Memory\MemoryService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Exceptions;
use Tests\TestCase;

class MemoryRetrievalTest extends TestCase
{
    use RefreshDatabase;

    private string $root;

    protected function setUp(): void
    {
        parent::setUp();
        $this->root = sys_get_temp_dir().DIRECTORY_SEPARATOR.'vault-ret-'.uniqid();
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

    private function emp(string $code, string $status = 'active'): Employee
    {
        $d = Department::firstOrCreate(['key' => 'eng'], ['name' => 'Engineering']);

        return Employee::create(['employee_id' => $code, 'name' => $code, 'role' => 'Dev', 'department_id' => $d->id, 'status' => $status]);
    }

    private function proj(string $key): Project
    {
        return Project::firstOrCreate(['key' => $key], ['name' => $key]);
    }

    private function member(Project $p, Employee $e): void
    {
        ProjectMember::firstOrCreate(['project_id' => $p->id, 'employee_id' => $e->id]);
    }

    private function note(array $o = []): MemoryRecord
    {
        $r = app(MemoryService::class)->capture(array_merge([
            'kind' => 'decision', 'title' => 'Zebrafish policy', 'body' => 'zebrafish rule applies', 'scope' => 'org', 'created_by' => 'X-1',
        ], $o));
        $this->assertNotNull($r);

        return $r;
    }

    private function ids($c): array
    {
        return $c->pluck('id')->sort()->values()->all();
    }

    public function test_isolation_project_a_notes_never_reach_project_b(): void
    {
        $a = $this->proj('AAA');
        $b = $this->proj('BBB');
        $e = $this->emp('E-1');
        $this->member($b, $e);
        $noteA = $this->note(['scope' => 'project', 'project_id' => $a->id, 'title' => 'Zebrafish in A', 'body' => 'zebrafish secret of A']);
        $noteB = $this->note(['scope' => 'project', 'project_id' => $b->id, 'title' => 'Zebrafish in B', 'body' => 'zebrafish detail of B']);

        $res = app(MemoryRetriever::class)->retrieve($e, $b, 'zebrafish');
        $this->assertSame([$noteB->id], $this->ids($res));

        // Even an employee in both projects only sees the project they are working in.
        $this->member($a, $e);
        $this->assertSame([$noteA->id], $this->ids(app(MemoryRetriever::class)->retrieve($e, $a, 'zebrafish')));
        $this->assertSame([$noteB->id], $this->ids(app(MemoryRetriever::class)->retrieve($e, $b, 'zebrafish')));
    }

    public function test_non_member_gets_no_project_notes(): void
    {
        $a = $this->proj('AAA');
        $e = $this->emp('E-1');
        $this->note(['scope' => 'project', 'project_id' => $a->id]);
        $this->assertCount(0, app(MemoryRetriever::class)->retrieve($e, $a, 'zebrafish'));
        $this->assertSame(1, DB::table('audit_logs')->where('action', 'project.access.denied')->count());
    }

    public function test_inactive_member_gets_no_project_notes_but_still_org_notes(): void
    {
        $a = $this->proj('AAA');
        $e = $this->emp('E-1', 'inactive');
        $this->member($a, $e);
        $this->note(['scope' => 'project', 'project_id' => $a->id]);
        $org = $this->note(['scope' => 'org', 'ceo' => true, 'title' => 'Zebrafish org', 'body' => 'zebrafish org']);
        $this->assertSame([$org->id], $this->ids(app(MemoryRetriever::class)->retrieve($e, $a, 'zebrafish')));
    }

    public function test_null_project_returns_only_org_and_own_employee_notes(): void
    {
        $a = $this->proj('AAA');
        $e = $this->emp('E-1');
        $this->member($a, $e);
        $this->note(['scope' => 'project', 'project_id' => $a->id]);
        $org = $this->note(['scope' => 'org']);
        $mine = $this->note(['scope' => 'employee', 'employee_id' => $e->id, 'title' => 'Zebrafish mine', 'body' => 'zebrafish mine']);
        $this->assertSame($this->ids(collect([$org, $mine])), $this->ids(app(MemoryRetriever::class)->retrieve($e, null, 'zebrafish')));
    }

    public function test_employee_private_notes_only_for_that_employee(): void
    {
        $e1 = $this->emp('E-1');
        $e2 = $this->emp('E-2');
        $n = $this->note(['scope' => 'employee', 'employee_id' => $e1->id]);
        $this->assertSame([$n->id], $this->ids(app(MemoryRetriever::class)->retrieve($e1, null, 'zebrafish')));
        $this->assertCount(0, app(MemoryRetriever::class)->retrieve($e2, null, 'zebrafish'));
        $p = $this->proj('AAA');
        $this->member($p, $e2);
        $this->assertCount(0, app(MemoryRetriever::class)->retrieve($e2, $p, 'zebrafish'));
    }

    public function test_proposed_and_rejected_never_returned(): void
    {
        $e = $this->emp('E-1');
        $p = $this->proj('AAA');
        $this->member($p, $e);
        $prop = $this->note(['kind' => 'lesson', 'scope' => 'org']); // proposed
        $this->assertSame('proposed', $prop->status);
        $rej = $this->note(['scope' => 'project', 'project_id' => $p->id, 'title' => 'Zebrafish rej', 'body' => 'zebrafish rej']);
        $rej->update(['status' => 'rejected']);
        $emp = $this->note(['scope' => 'employee', 'employee_id' => $e->id, 'title' => 'Zebrafish emp', 'body' => 'zebrafish emp']);
        $emp->update(['status' => 'proposed']);
        $this->assertCount(0, app(MemoryRetriever::class)->retrieve($e, $p, 'zebrafish'));
    }

    public function test_unreviewed_org_note_never_returned(): void
    {
        $e = $this->emp('E-1');
        $n = $this->note(['scope' => 'org']);
        $n->update(['status' => 'unreviewed']);
        $this->assertCount(0, app(MemoryRetriever::class)->retrieve($e, null, 'zebrafish'));
    }

    public function test_unreviewed_project_and_employee_notes_are_returned_in_scope(): void
    {
        $e = $this->emp('E-1');
        $p = $this->proj('AAA');
        $this->member($p, $e);
        $n1 = $this->note(['kind' => 'outcome', 'scope' => 'project', 'project_id' => $p->id]);
        $n2 = $this->note(['kind' => 'outcome', 'scope' => 'employee', 'employee_id' => $e->id, 'title' => 'Zebrafish two', 'body' => 'zebrafish two']);
        $this->assertSame('unreviewed', $n1->status);
        $this->assertSame($this->ids(collect([$n1, $n2])), $this->ids(app(MemoryRetriever::class)->retrieve($e, $p, 'zebrafish')));
    }

    public function test_broken_rows_never_returned(): void
    {
        $e = $this->emp('E-1');
        $n = $this->note(['scope' => 'org']);
        $n->update(['broken' => true]);
        file_put_contents($this->root.DIRECTORY_SEPARATOR.str_replace('/', DIRECTORY_SEPARATOR, $n->path), "no frontmatter zebrafish\n");
        $this->assertCount(0, app(MemoryRetriever::class)->retrieve($e, null, 'zebrafish'));
        $this->assertTrue((bool) $n->fresh()->broken);
    }

    public function test_invisible_notes_never_consume_the_limit(): void
    {
        $a = $this->proj('AAA');
        $b = $this->proj('BBB');
        $e = $this->emp('E-1');
        $this->member($b, $e);
        // Many highly relevant notes in the other project outrank the one visible, weakly relevant note.
        for ($i = 0; $i < 8; $i++) {
            $this->note(['scope' => 'project', 'project_id' => $a->id, 'title' => "Zebrafish zebrafish $i", 'body' => 'zebrafish zebrafish zebrafish zebrafish']);
        }
        $mine = $this->note(['scope' => 'project', 'project_id' => $b->id, 'title' => 'Other thing', 'body' => 'a long text '.str_repeat('filler ', 50).' zebrafish once']);
        $this->assertSame([$mine->id], $this->ids(app(MemoryRetriever::class)->retrieve($e, $b, 'zebrafish')));
    }

    public function test_limit_is_five(): void
    {
        $e = $this->emp('E-1');
        for ($i = 0; $i < 8; $i++) {
            $this->note(['scope' => 'org', 'title' => "Zebrafish $i", 'body' => "zebrafish number $i"]);
        }
        $this->assertCount(5, app(MemoryRetriever::class)->retrieve($e, null, 'zebrafish'));
        $this->assertCount(2, app(MemoryRetriever::class)->retrieve($e, null, 'zebrafish', 2));
    }

    public function test_ranking_prefers_better_match(): void
    {
        $e = $this->emp('E-1');
        $weak = $this->note(['title' => 'Weak', 'body' => 'mentions zebrafish '.str_repeat('other words ', 30)]);
        $strong = $this->note(['title' => 'Zebrafish', 'body' => 'zebrafish zebrafish zebrafish']);
        $res = app(MemoryRetriever::class)->retrieve($e, null, 'zebrafish');
        $this->assertSame($strong->id, $res->first()->id);
        $this->assertCount(2, $res);
    }

    public function test_edited_file_changes_results_and_deleted_file_disappears(): void
    {
        $e = $this->emp('E-1');
        $this->note(['title' => 'Keeper', 'body' => 'charlie keeper']); // indexer refuses to empty the vault
        $n = $this->note(['title' => 'Note', 'body' => 'alpha unique']);
        $file = $this->root.DIRECTORY_SEPARATOR.str_replace('/', DIRECTORY_SEPARATOR, $n->path);
        $this->assertSame(1, app(MemoryRetriever::class)->retrieve($e, null, 'alpha')->count());

        file_put_contents($file, str_replace('alpha unique', 'bravo unique', file_get_contents($file)));
        $this->assertCount(0, app(MemoryRetriever::class)->retrieve($e, null, 'alpha'));
        $this->assertCount(1, app(MemoryRetriever::class)->retrieve($e, null, 'bravo'));

        unlink($file);
        $this->assertCount(0, app(MemoryRetriever::class)->retrieve($e, null, 'bravo'));
    }

    public function test_hostile_queries_do_not_error(): void
    {
        Exceptions::fake();
        $e = $this->emp('E-1');
        $p = $this->proj('AAA');
        $this->member($p, $e);
        $org = $this->note(['scope' => 'org', 'title' => 'বাংলা নোট', 'body' => 'এটি একটি পরীক্ষা বাংলা zebrafish']);
        $r = app(MemoryRetriever::class);
        foreach (['', '   ', "\n\t", str_repeat('zebrafish ', 700), "' | & ! (", '"unclosed', '); DROP TABLE memory_records;--', ':* <-> !!', "nul\0byte", 'বাংলা নোট', "\xB1\x31 bad utf8", '-', 'OR OR AND'] as $q) {
            $this->assertInstanceOf(\Illuminate\Support\Collection::class, $r->retrieve($e, $p, $q));
        }
        $this->assertCount(0, $r->retrieve($e, $p, ''));
        $this->assertCount(0, $r->retrieve($e, $p, "  \n "));
        $this->assertCount(1, $r->retrieve($e, $p, 'বাংলা'));
        foreach (["zebrafish' | & ! (", '-zebrafish', '"zebrafish', 'zebrafish:*', '!zebrafish <-> (x', "zebrafish\0"] as $q) {
            $this->assertSame([$org->id], $this->ids($r->retrieve($e, $p, $q)), "query: $q");
        }
        $this->assertTrue(\Illuminate\Support\Facades\Schema::hasTable('memory_records'));
        Exceptions::assertNothingReported();
    }

    public function test_status_variants_in_other_scopes_are_not_returned(): void
    {
        $a = $this->proj('AAA');
        $b = $this->proj('BBB');
        $e = $this->emp('E-1');
        $this->member($b, $e);
        $other = $this->note(['kind' => 'outcome', 'scope' => 'project', 'project_id' => $a->id]);
        $this->assertSame('unreviewed', $other->status);
        $orgRej = $this->note(['scope' => 'org', 'title' => 'Zebrafish orgrej', 'body' => 'zebrafish orgrej']);
        $orgRej->update(['status' => 'rejected']);
        $projProp = $this->note(['scope' => 'project', 'project_id' => $b->id, 'title' => 'Zebrafish projprop', 'body' => 'zebrafish projprop']);
        $projProp->update(['status' => 'proposed']);
        $projRej = $this->note(['scope' => 'project', 'project_id' => $b->id, 'title' => 'Zebrafish projrej', 'body' => 'zebrafish projrej']);
        $projRej->update(['status' => 'rejected']);
        $this->assertCount(0, app(MemoryRetriever::class)->retrieve($e, $b, 'zebrafish'));
    }

    public function test_internal_failure_returns_empty_and_reports_once(): void
    {
        Exceptions::fake();
        $e = $this->emp('E-1');
        $this->note(['scope' => 'org']);
        $this->assertCount(1, app(MemoryRetriever::class)->retrieve($e, null, 'zebrafish'));

        $bad = \Mockery::mock(MemoryIndexer::class);
        $bad->shouldReceive('syncIfStale')->andThrow(new \RuntimeException('db down'));
        $res = (new MemoryRetriever($bad))->retrieve($e, null, 'zebrafish');
        $this->assertCount(0, $res);
        Exceptions::assertReported(fn (\RuntimeException $x) => $x->getMessage() === 'db down');
        $this->assertCount(1, Exceptions::reported());
    }

    public function test_very_long_query_is_truncated_so_late_terms_are_ignored(): void
    {
        $e = $this->emp('E-1');
        $this->note(['title' => 'Late', 'body' => 'needleword here']);
        $q = collect(range(1, 400))->map(fn ($i) => "filler$i")->implode(' ').' needleword';
        $this->assertCount(0, app(MemoryRetriever::class)->retrieve($e, null, $q));
        $this->assertCount(1, app(MemoryRetriever::class)->retrieve($e, null, 'needleword'));
        $this->assertCount(1, app(MemoryRetriever::class)->retrieve($e, null, 'unrelated words needleword'), 'terms are OR-ed');
    }
}
