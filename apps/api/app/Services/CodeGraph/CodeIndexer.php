<?php

namespace App\Services\CodeGraph;

use App\Models\ProjectRepository;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Process;
use Illuminate\Support\Str;

/**
 * Builds the file and symbol index of a repository's local checkout. Only tracked source files are read (git ls-files, so
 * ignored files never are), secret-looking names, symlinks, binaries and large files are skipped, and only symbol names
 * and line numbers are stored, never source text.
 */
class CodeIndexer
{
    public const MAX_FILES = 20000;

    public const MAX_BYTES = 512 * 1024;

    private const LANG = [
        'php' => 'php', 'ts' => 'typescript', 'tsx' => 'typescript', 'js' => 'javascript', 'jsx' => 'javascript', 'mjs' => 'javascript',
        'py' => 'python', 'go' => 'go', 'rs' => 'rust', 'java' => 'java', 'cs' => 'csharp', 'rb' => 'ruby',
    ];

    /** language => list of [regex with the name in group 1, kind] */
    private const PATTERNS = [
        'php' => [['/^\s*(?:abstract\s+|final\s+)?(?:class|interface|trait|enum)\s+(\w+)/', 'class'], ['/^\s*(?:(?:public|protected|private|static|abstract|final)\s+)*function\s+&?(\w+)\s*\(/', 'function']],
        'typescript' => [['/^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?(?:class|interface|enum)\s+(\w+)/', 'class'], ['/^\s*(?:export\s+)?type\s+(\w+)\s*(?:<[^>]*>)?\s*=/', 'type'], ['/^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*(\w+)/', 'function'], ['/^\s*(?:export\s+)?(?:const|let|var)\s+(\w+)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\([^)]*\)|\w+)\s*(?::[^=]+)?=>/', 'function']],
        'javascript' => [['/^\s*(?:export\s+)?(?:default\s+)?class\s+(\w+)/', 'class'], ['/^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*(\w+)/', 'function'], ['/^\s*(?:export\s+)?(?:const|let|var)\s+(\w+)\s*=\s*(?:async\s*)?(?:\([^)]*\)|\w+)\s*=>/', 'function']],
        'python' => [['/^\s*class\s+(\w+)/', 'class'], ['/^\s*(?:async\s+)?def\s+(\w+)\s*\(/', 'function']],
        'go' => [['/^type\s+(\w+)\s+(?:struct|interface)/', 'class'], ['/^func\s+(?:\([^)]*\)\s*)?(\w+)\s*\(/', 'function']],
        'rust' => [['/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:struct|enum|trait)\s+(\w+)/', 'class'], ['/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+(\w+)/', 'function']],
        'java' => [['/^\s*(?:(?:public|protected|private|static|abstract|final)\s+)*(?:class|interface|enum|record)\s+(\w+)/', 'class']],
        'csharp' => [['/^\s*(?:(?:public|internal|protected|private|static|abstract|sealed|partial)\s+)*(?:class|interface|struct|enum|record)\s+(\w+)/', 'class']],
        'ruby' => [['/^\s*(?:class|module)\s+(\w+)/', 'class'], ['/^\s*def\s+(?:self\.)?(\w+[?!]?)/', 'function']],
    ];

    /** @return array{files:int, symbols:int} */
    public function index(ProjectRepository $repo): array
    {
        $root = $repo->local_path ? realpath($repo->local_path) : false;
        if ($root === false || ! is_dir($root)) {
            throw new \InvalidArgumentException('This repository has no readable local checkout.');
        }
        // The checkout itself must be the git top level: a folder inside some other repository would index that one.
        $top = Process::path($root)->run(['git', 'rev-parse', '--show-toplevel']);
        if (! $top->successful() || realpath(trim($top->output())) !== $root) {
            throw new \RuntimeException('The local checkout is not the root of a git repository.');
        }
        $listed = Process::path($root)->run(['git', 'ls-files', '-z']);
        if (! $listed->successful()) {
            throw new \RuntimeException('Could not list the repository files.');
        }

        $rows = [];
        foreach (explode("\0", $listed->output()) as $rel) {
            if ($rel === '' || count($rows) >= self::MAX_FILES) {
                continue;
            }
            $lang = self::LANG[strtolower(pathinfo($rel, PATHINFO_EXTENSION))] ?? null;
            if ($lang === null || self::secretName($rel) || strlen($rel) > 500) {
                continue;
            }
            $abs = $root.DIRECTORY_SEPARATOR.str_replace('/', DIRECTORY_SEPARATOR, $rel);
            if (is_link($abs) || ! is_file($abs)) {
                continue;
            }
            $size = filesize($abs);
            if ($size === false || $size > self::MAX_BYTES) {
                continue;
            }
            $text = file_get_contents($abs);
            if ($text === false || str_contains(substr($text, 0, 4096), "\0")) {
                continue;
            }
            $rows[] = ['path' => $rel, 'language' => $lang, 'bytes' => $size, 'symbols' => self::symbols($lang, $text)];
        }

        $total = 0;
        DB::transaction(function () use ($repo, $rows, &$total) {
            DB::table('code_files')->where('repository_id', $repo->id)->delete();
            $now = now();
            foreach (array_chunk($rows, 200) as $chunk) {
                $files = [];
                $syms = [];
                foreach ($chunk as $r) {
                    $id = (string) Str::uuid();
                    $files[] = ['id' => $id, 'repository_id' => $repo->id, 'path' => $r['path'], 'language' => $r['language'], 'bytes' => $r['bytes'], 'indexed_at' => $now];
                    foreach ($r['symbols'] as [$name, $kind, $line]) {
                        $syms[] = ['id' => (string) Str::uuid(), 'file_id' => $id, 'name' => $name, 'kind' => $kind, 'line' => $line];
                        $total++;
                    }
                }
                DB::table('code_files')->insert($files);
                foreach (array_chunk($syms, 1000) as $s) {
                    DB::table('code_symbols')->insert($s);
                }
            }
        });

        return ['files' => count($rows), 'symbols' => $total];
    }

    /** Names that commonly hold secrets are never opened. */
    public static function secretName(string $path): bool
    {
        $base = strtolower(basename($path));

        return (bool) preg_match('/^\.env|\.(pem|key|p12|pfx|crt|cer|keystore|jks)$|^id_(rsa|dsa|ecdsa|ed25519)|secret|credential|password|\.npmrc$|\.netrc$|^\.git/', $base);
    }

    /** @return list<array{0:string,1:string,2:int}> [name, kind, line] */
    public static function symbols(string $language, string $text): array
    {
        $out = [];
        foreach (preg_split('/\R/', $text) ?: [] as $i => $line) {
            if (strlen($line) > 400) {
                continue;
            }
            foreach (self::PATTERNS[$language] ?? [] as [$re, $kind]) {
                if (preg_match($re, $line, $m)) {
                    $out[] = [$m[1], $kind, $i + 1];
                    break;
                }
            }
        }

        return $out;
    }
}
