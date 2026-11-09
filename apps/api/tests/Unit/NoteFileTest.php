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

    public function test_parses_block_style_source_refs_from_obsidian(): void
    {
        $raw = str_replace(
            'source_refs: ["task:12","report:\"x\""]',
            "source_refs:\n  - task:12\n  - \"report:\\\"x\\\"\"",
            $this->note('hello')->render()
        );
        $this->assertStringContainsString("source_refs:\n  - task:12", $raw);
        $p = NoteFile::parse($raw);
        $this->assertNotNull($p);
        $this->assertSame(['task:12', 'report:"x"'], $p->sourceRefs);
        $this->assertSame('hello', $p->body);
        $this->assertSame('employee:7', $p->createdBy);
    }

    public function test_stray_list_item_does_not_null_note(): void
    {
        $raw = str_replace("kind: lesson\n", "kind: lesson\n  - stray\n", $this->note('hello')->render());
        $this->assertNotNull(NoteFile::parse($raw));
    }

    public function test_duplicate_frontmatter_key_is_broken(): void
    {
        $raw = str_replace("status: approved\n", "status: approved\nstatus: rejected\n", $this->note('hello')->render());
        $this->assertNull(NoteFile::parse($raw));
        $raw = str_replace("kind: lesson\n", "kind: lesson\nkind: decision\n", $this->note('hello')->render());
        $this->assertNull(NoteFile::parse($raw));
    }

    public function test_missing_status_defaults_approved_only_for_ceo_created_notes(): void
    {
        $base = str_replace("status: approved\n", '', $this->note('hello')->render());
        $this->assertNull(NoteFile::parse($base), 'employee-created note without status stays invalid');
        $ceo =preg_replace('/^created_by: .*$/m', 'created_by: ceo:42', $base);
        $this->assertSame('approved', NoteFile::parse($ceo)?->status);
        $anon = preg_replace('/^created_by: .*$/m', 'created_by: ', $base);
        $this->assertSame('approved', NoteFile::parse($anon)?->status);
        $none = preg_replace('/^created_by: .*\n/m', '', $base);
        $this->assertSame('approved', NoteFile::parse($none)?->status);
        // Other required fields are still required.
        $noKind = preg_replace('/^kind: .*\n/m', '', $ceo);
        $this->assertNull(NoteFile::parse($noKind));
    }

    public function test_with_status_swaps_only_the_status_line(): void
    {
        $raw = str_replace("\n", "\r\n", $this->note('status: proposed in body')->render());
        $out = NoteFile::withStatus($raw, 'rejected');
        $this->assertSame(str_replace("status: approved\r\n", "status: rejected\r\n", $raw), $out);
        $this->assertNull(NoteFile::withStatus("---\nid: a\n---\nbody", 'approved'));
        $this->assertNull(NoteFile::withStatus('no frontmatter', 'approved'));
    }

    public function test_invalid_input_is_null(): void
    {
        $this->assertNull(NoteFile::parse('no frontmatter'));
        $this->assertNull(NoteFile::parse("---\nid: a\nno closing"));
        $this->assertNull(NoteFile::parse("---\nid: a\n---\n# T\n\nbody"));
        $this->assertNull(NoteFile::parse($this->note("   \n")->render()));
    }
}
