<?php

namespace App\Services\Memory;

/**
 * One markdown note: a hand-rolled `key: value` frontmatter block, `# title`, then the body.
 * Strings are bare when simple, JSON-quoted otherwise; arrays are JSON.
 */
final class NoteFile
{
    /**
     * @param  array<int, string>  $sourceRefs
     */
    public function __construct(
        public readonly string $id,
        public readonly string $kind,
        public readonly string $scope,
        public readonly ?string $scopeId,
        public readonly string $status,
        public readonly string $title,
        public readonly string $body,
        public readonly float $confidence,
        public readonly array $sourceRefs,
        public readonly string $createdBy,
        public readonly string $createdAt,
    ) {}

    public function render(): string
    {
        $title = trim(preg_replace('/\s+/u', ' ', $this->title) ?? '');

        $fm = [
            'id' => self::scalar($this->id),
            'kind' => self::scalar($this->kind),
            'scope' => self::scalar($this->scope),
            'scope_id' => $this->scopeId === null ? '' : self::scalar($this->scopeId),
            'status' => self::scalar($this->status),
            'confidence' => (string) $this->confidence,
            'source_refs' => json_encode(array_values($this->sourceRefs), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
            'created_by' => self::scalar($this->createdBy),
            'created_at' => self::scalar($this->createdAt),
        ];

        $out = "---\n";
        foreach ($fm as $k => $v) {
            $out .= $k.': '.$v."\n";
        }

        return $out."---\n# ".$title."\n\n".$this->body."\n";
    }

    public static function parse(string $raw): ?self
    {
        $raw = ltrim(str_replace("\r\n", "\n", $raw), "\u{FEFF}");
        if (! str_starts_with($raw, "---\n")) {
            return null;
        }
        $rest = substr($raw, 4);
        // The first line that is exactly `---` closes the frontmatter; later `---` lines belong to the body.
        if (! preg_match('/^---[ \t]*$/m', $rest, $m, PREG_OFFSET_CAPTURE)) {
            return null;
        }
        $head = substr($rest, 0, $m[0][1]);
        $after = substr($rest, $m[0][1] + strlen($m[0][0]));
        $after = ltrim($after, "\n") === $after ? $after : substr($after, 1);

        $fm = [];
        $lists = [];
        $lastKey = null;
        foreach (explode("\n", $head) as $line) {
            if (trim($line) === '') {
                continue;
            }
            // Block-style list item (Obsidian Properties rewrites arrays this way).
            if (preg_match('/^\s+-(?:\s+(.*))?$/', $line, $lm)) {
                if ($lastKey !== null) {
                    $lists[$lastKey][] = self::decode($lm[1] ?? '');
                }

                continue;
            }
            $pos = strpos($line, ':');
            if ($pos === false) {
                return null;
            }
            $lastKey = trim(substr($line, 0, $pos));
            $fm[$lastKey] = trim(substr($line, $pos + 1));
        }

        foreach (['id', 'kind', 'scope', 'status'] as $req) {
            if (! isset($fm[$req]) || self::decode($fm[$req]) === '') {
                return null;
            }
        }

        $title = '';
        if (preg_match('/\A# ?([^\n]*)\n?/', $after, $tm)) {
            $title = trim($tm[1]);
            $after = substr($after, strlen($tm[0]));
        }
        if (str_starts_with($after, "\n")) {
            $after = substr($after, 1);
        }
        $body = str_ends_with($after, "\n") ? substr($after, 0, -1) : $after;
        if (trim($body) === '') {
            return null;
        }

        $refs = [];
        if (isset($lists['source_refs'])) {
            $refs = array_values(array_filter($lists['source_refs'], fn ($r) => $r !== ''));
        } elseif (($fm['source_refs'] ?? '') !== '') {
            $d = json_decode($fm['source_refs'], true);
            if (is_array($d)) {
                $refs = array_values(array_map('strval', array_filter($d, 'is_scalar')));
            }
        }
        $scopeId = isset($fm['scope_id']) ? self::decode($fm['scope_id']) : '';

        return new self(
            id: self::decode($fm['id']),
            kind: self::decode($fm['kind']),
            scope: self::decode($fm['scope']),
            scopeId: $scopeId === '' ? null : $scopeId,
            status: self::decode($fm['status']),
            title: $title,
            body: $body,
            confidence: is_numeric($fm['confidence'] ?? null) ? (float) $fm['confidence'] : 0.5,
            sourceRefs: $refs,
            createdBy: self::decode($fm['created_by'] ?? ''),
            createdAt: self::decode($fm['created_at'] ?? ''),
        );
    }

    private static function scalar(string $v): string
    {
        if ($v !== '' && preg_match('/^[A-Za-z0-9_.:+@\-]+$/', $v) && ! in_array(strtolower($v), ['null', 'true', 'false'], true)) {
            return $v;
        }

        return json_encode($v, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    }

    private static function decode(string $v): string
    {
        $v = trim($v);
        if (strlen($v) >= 2 && $v[0] === '"') {
            $d = json_decode($v, true);
            if (is_string($d)) {
                return $d;
            }
        }

        return $v;
    }
}
