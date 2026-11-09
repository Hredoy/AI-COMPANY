<?php

namespace Tests\Unit;

use App\Services\Memory\NoteFile;
use App\Services\Memory\Vault;
use PHPUnit\Framework\TestCase;

class VaultTest extends TestCase
{
    private string $base;

    protected function setUp(): void
    {
        $this->base = sys_get_temp_dir().DIRECTORY_SEPARATOR.'vault-test-'.bin2hex(random_bytes(4));
        mkdir($this->base);
    }

    protected function tearDown(): void
    {
        $it = new \RecursiveIteratorIterator(new \RecursiveDirectoryIterator($this->base, \FilesystemIterator::SKIP_DOTS), \RecursiveIteratorIterator::CHILD_FIRST);
        foreach ($it as $f) {
            $f->isDir() ? rmdir($f->getPathname()) : unlink($f->getPathname());
        }
        rmdir($this->base);
    }

    private function note(): NoteFile
    {
        return new NoteFile('abcdef12-0000', 'lesson', 'org', null, 'approved', 'T', 'body', 0.5, [], 'ceo', '2026-01-01T00:00:00+00:00');
    }

    private function vault(): Vault
    {
        return new Vault($this->base.'/a/../vault');
    }

    public function test_creates_and_normalises_root(): void
    {
        $this->vault();
        $this->assertDirectoryExists($this->base.'/vault');
    }

    public function test_rel_path_layout_and_slug(): void
    {
        $v = $this->vault();
        $id = 'abcdef12-3456-7890-aaaa-bbbbbbbbbbbb';
        $this->assertSame('projects/etc/hello-world-abcdef12.md', $v->relPath('project', '../../etc', 'Hello, World!', $id));
        $this->assertSame('org/hello-world-abcdef12.md', $v->relPath('org', null, 'Hello, World!', $id));
        $this->assertSame('employees/7/x-abcdef12.md', $v->relPath('employee', '7', 'x', $id));
        $nasty = $v->relPath('project', '..\\..\\C:\\x'."\0", 't', $id);
        $this->assertStringStartsWith('projects/', $nasty);
        $this->assertStringNotContainsString('..', $nasty);
        $this->assertSame(60 + strlen('org/-abcdef12.md'), strlen($v->relPath('org', null, str_repeat('a', 200), $id)));
    }

    public function test_non_latin_title_falls_back_to_note(): void
    {
        $this->assertSame('org/note-abcdef12.md', $this->vault()->relPath('org', null, 'বাংলা শিরোনাম', 'abcdef12-x'));
    }

    public function test_write_read_files_delete(): void
    {
        $v = $this->vault();
        $v->write('projects/p/a-abcdef12.md', $this->note());
        $v->write('org/b.md', $this->note());
        $this->assertNotNull(NoteFile::parse($v->read('projects/p/a-abcdef12.md')));
        $files = $v->files();
        sort($files);
        $this->assertSame(['org/b.md', 'projects/p/a-abcdef12.md'], $files);
        $this->assertNull($v->read('org/missing.md'));
        $v->delete('org/b.md');
        $v->delete('org/b.md');
        $this->assertSame(['projects/p/a-abcdef12.md'], $v->files());
    }

    public function test_rejects_colon_in_path(): void
    {
        $this->expectException(\InvalidArgumentException::class);
        $this->vault()->write('org/a:b.md', $this->note());
    }

    public function test_symlink_or_junction_cannot_escape(): void
    {
        $v = $this->vault();
        $outside = $this->base.'/outside';
        mkdir($outside);
        $link = $this->base.'/vault/link';
        $made = @symlink($outside, $link);
        if (! $made && DIRECTORY_SEPARATOR === '\\') {
            @exec('mklink /J '.escapeshellarg(str_replace('/', '\\', $link)).' '.escapeshellarg(str_replace('/', '\\', $outside)).' 2>&1', $o, $code);
            $made = is_dir($link);
        }
        if (! $made) {
            $this->markTestSkipped('Cannot create symlink/junction on this platform.');
        }
        try {
            foreach (['write', 'read', 'delete'] as $m) {
                try {
                    $m === 'write' ? $v->write('link/x.md', $this->note()) : $v->$m('link/x.md');
                    $this->fail("$m followed link");
                } catch (\InvalidArgumentException) {
                    $this->addToAssertionCount(1);
                }
            }
            $this->assertFileDoesNotExist($outside.'/x.md');
        } finally {
            is_link($link) && ! is_dir($link) ? unlink($link) : @rmdir($link);
            if (file_exists($link)) {
                @unlink($link);
            }
        }
    }

    public function test_rejects_escaping_paths(): void
    {
        $v = $this->vault();
        foreach (['../evil.md', 'a/../../evil.md', '/etc/x.md', 'C:/x.md', 'a\\b.md', "a\0.md", '', 'org/..', 'a/../b.md'] as $bad) {
            foreach (['write', 'read', 'delete'] as $m) {
                try {
                    $m === 'write' ? $v->write($bad, $this->note()) : $v->$m($bad);
                    $this->fail("$m accepted ".json_encode($bad));
                } catch (\InvalidArgumentException) {
                    $this->addToAssertionCount(1);
                }
            }
        }
        $this->assertFileDoesNotExist($this->base.'/evil.md');
    }
}
