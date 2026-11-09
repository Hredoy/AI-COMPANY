<?php

namespace Tests\Feature;

use App\Models\MemoryRecord;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Tests\TestCase;

class MemorySchemaTest extends TestCase
{
    use RefreshDatabase;

    private function row(array $o = []): array
    {
        return array_merge([
            'path' => 'org/'.uniqid().'.md', 'kind' => 'lesson', 'scope' => 'org', 'status' => 'approved',
            'title' => 'T', 'body' => 'hello world', 'source_refs' => '[]', 'content_hash' => str_repeat('a', 64),
        ], $o);
    }

    public function test_memory_tables_enforce_vocabulary(): void
    {
        $this->assertSame(5, config('memory.retrieval_limit'));
        $this->assertSame(4000, config('memory.prompt_char_cap'));
        $this->assertSame(10, config('memory.sync_ttl_seconds'));
        $this->assertTrue(Schema::hasColumn('meeting_reports', 'lessons'));
        $this->assertTrue(Schema::hasTable('memory_usages'));
        $this->expectException(QueryException::class);
        MemoryRecord::create($this->row(['status' => 'bogus']));
    }

    public function test_dedupe_key_is_unique(): void
    {
        MemoryRecord::create($this->row(['dedupe_key' => 'k1']));
        $this->expectException(QueryException::class);
        MemoryRecord::create($this->row(['dedupe_key' => 'k1']));
    }

    public function test_round_trip_and_search_column(): void
    {
        $m = MemoryRecord::create($this->row(['source_refs' => [['type' => 'task', 'id' => 'x']]]));
        $m = MemoryRecord::find($m->id);
        $this->assertEquals([['type' => 'task', 'id' => 'x']], $m->source_refs);
        $this->assertFalse((bool) $m->broken);
        $this->assertSame(50, (int) DB::table('memory_records')->value('confidence'));
        $this->assertSame(1, DB::table('memory_records')->whereRaw("search @@ to_tsquery('simple','hello')")->count());
    }
}
