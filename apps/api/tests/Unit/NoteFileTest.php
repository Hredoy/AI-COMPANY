<?php

namespace Tests\Unit;

use App\Services\Memory\NoteFile;
use PHPUnit\Framework\TestCase;

class NoteFileTest extends TestCase
{
    private function note(string $body = "Use [[Deploy Checklist]] first.\n\n---\nnot frontmatter\n---\nend"): NoteFile
    {
        return new NoteFile(
            id: '0b0e1c52-1111-4222-8333-444455556666',
            kind: 'lesson',
            scope: 'project',
            scopeId: 'web-app',
            status: 'approved',
            title: 'Retry: flaky "tests" #1',
            body: $body,
            confidence: 0.75,
            sourceRefs: ['task:12', 'report:"x"'],
            createdBy: 'employee:7',
            createdAt: '2026-11-10T09:00:00+00:00',
        );
    }

    public function test_round_trips_every_field_and_links(): void
    {
        $n = $this->note();
        $p = NoteFile::parse($n->render());
        $this->assertNotNull($p);
        $this->assertEquals($n, $p);
        $this->assertStringContainsString('[[Deploy Checklist]]', $p->body);
    }

    public function test_round_trips_null_scope_id_and_bengali(): void
    {
        $n = new NoteFile('i1', 'decision', 'org', null, 'approved', 'সিদ্ধান্ত', 'বাংলা body', 0.5, [], 'ceo', '2026-01-01T00:00:00+00:00');
        $this->assertEquals($n, NoteFile::parse($n->render()));
    }

    public function test_parses_crlf_edited_file(): void
    {
        $raw = str_replace("\n", "\r\n", $this->note('hello')->render());
        $this->assertSame('hello', NoteFile::parse($raw)?->body);
    }

    public function test_invalid_input_is_null(): void
    {
        $this->assertNull(NoteFile::parse('no frontmatter'));
        $this->assertNull(NoteFile::parse("---\nid: a\nno closing"));
        $this->assertNull(NoteFile::parse("---\nid: a\n---\n# T\n\nbody"));
        $this->assertNull(NoteFile::parse($this->note("   \n")->render()));
    }
}
