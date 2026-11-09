<?php

namespace App\Services\Memory;

use InvalidArgumentException;

/**
 * Plain-markdown vault on disk. Every relative path is validated; nothing outside the root is touched.
 */
final class Vault
{
    private string $root;

    public function __construct(string $root)
    {
        if ($root === '' || str_contains($root, "\0")) {
            throw new InvalidArgumentException('Invalid vault root.');
        }
        if (! is_dir($root) && ! @mkdir($root, 0775, true) && ! is_dir($root)) {
            throw new InvalidArgumentException('Cannot create vault root.');
        }
        $real = realpath($root);
        if ($real === false) {
            throw new InvalidArgumentException('Cannot resolve vault root.');
        }
        $this->root = rtrim(str_replace('\\', '/', $real), '/');
    }

    public function relPath(string $scope, ?string $scopeKey, string $title, string $id): string
    {
        $slug = self::slug($title);
        $name = $slug.'-'.substr(self::slug($id, 'x'), 0, 8).'.md';

        return match ($scope) {
            'project' => 'projects/'.self::slug((string) $scopeKey, 'general').'/'.$name,
            'employee' => 'employees/'.self::slug((string) $scopeKey, 'general').'/'.$name,
            default => 'org/'.$name,
        };
    }

    public function write(string $rel, NoteFile $note): void
    {
        $abs = $this->resolve($rel);
        $dir = dirname($abs);
        if (! is_dir($dir) && ! @mkdir($dir, 0775, true) && ! is_dir($dir)) {
            throw new \RuntimeException('Cannot create vault folder.');
        }
        if (file_put_contents($abs, $note->render(), LOCK_EX) === false) {
            throw new \RuntimeException('Cannot write note.');
        }
    }

    /** Writes text byte for byte to an existing note (flips one frontmatter line without re-rendering). */
    public function writeRaw(string $rel, string $text): void
    {
        $abs = $this->resolve($rel);
        if (! is_file($abs) || file_put_contents($abs, $text, LOCK_EX) === false) {
            throw new \RuntimeException('Cannot write note.');
        }
    }

    public function read(string $rel): ?string
    {
        $abs = $this->resolve($rel);
        if (! is_file($abs)) {
            return null;
        }
        $c = @file_get_contents($abs);

        return $c === false ? null : $c;
    }

    public function delete(string $rel): void
    {
        $abs = $this->resolve($rel);
        if (is_file($abs)) {
            @unlink($abs);
        }
    }

    /** @return array<int, string> */
    public function files(): array
    {
        $out = [];
        $it = new \RecursiveIteratorIterator(
            new \RecursiveDirectoryIterator($this->root, \FilesystemIterator::SKIP_DOTS),
        );
        foreach ($it as $f) {
            if ($f->isFile() && ! $f->isLink() && strtolower($f->getExtension()) === 'md') {
                $out[] = ltrim(substr(str_replace('\\', '/', $f->getPathname()), strlen($this->root)), '/');
            }
        }

        return $out;
    }

    private function resolve(string $rel): string
    {
        if ($rel === '' || str_contains($rel, "\0") || str_contains($rel, '\\') || str_contains($rel, ':')
            || str_starts_with($rel, '/') || preg_match('/^[A-Za-z]:/', $rel)) {
            throw new InvalidArgumentException('Invalid vault path.');
        }
        $parts = [];
        foreach (explode('/', $rel) as $seg) {
            if ($seg === '..') {
                throw new InvalidArgumentException('Vault path escapes the root.');
            }
            if ($seg === '' || $seg === '.') {
                continue;
            }
            $parts[] = $seg;
        }
        if ($parts === [] || ! str_ends_with(strtolower(end($parts)), '.md')) {
            throw new InvalidArgumentException('Vault path must name a .md file.');
        }

        $abs = $this->root.'/'.implode('/', $parts);
        $this->assertInsideRoot($abs);

        return $abs;
    }

    /** A symlink/junction inside the vault must not lead outside it. */
    private function assertInsideRoot(string $abs): void
    {
        $probe = $abs;
        while (! file_exists($probe) && ! is_link($probe)) {
            $parent = dirname($probe);
            if ($parent === $probe) {
                throw new InvalidArgumentException('Vault path escapes the root.');
            }
            $probe = $parent;
        }
        $real = realpath($probe);
        if ($real === false) {
            throw new InvalidArgumentException('Vault path escapes the root.');
        }
        $real = rtrim(str_replace('\\', '/', $real), '/');
        $root = $this->root;
        if (DIRECTORY_SEPARATOR === '\\') {
            $real = strtolower($real);
            $root = strtolower($root);
        }
        if ($real !== $root && ! str_starts_with($real, $root.'/')) {
            throw new InvalidArgumentException('Vault path escapes the root.');
        }
    }

    private static function slug(string $s, string $fallback = 'note'): string
    {
        $s = strtolower(preg_replace('/[^A-Za-z0-9]+/', '-', $s) ?? '');
        $s = trim(substr(trim($s, '-'), 0, 60), '-');

        return $s === '' ? $fallback : $s;
    }
}
