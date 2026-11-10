<?php

namespace App\Services\Memory;

use App\Models\MemoryRecord;

/**
 * The Obsidian [[wikilink]] graph over indexed notes. Links resolve by note title (case-insensitive);
 * a link to a title no live note has is reported as unresolved, never dropped silently.
 */
final class LinkGraph
{
    /** @return array<int, string> link targets in order of appearance (alias and #heading removed) */
    public static function extract(string $text): array
    {
        $text = preg_replace('/```.*?```/s', '', $text) ?? '';
        $text = preg_replace('/`[^`\n]*`/', '', $text) ?? '';
        $text = preg_replace('/!\[\[[^\]\n]*\]\]/', '', $text) ?? '';
        preg_match_all('/\[\[([^\[\]\n]+)\]\]/', $text, $m);
        $out = [];
        foreach ($m[1] as $raw) {
            $target = trim(explode('#', explode('|', $raw, 2)[0], 2)[0]);
            if ($target !== '') {
                $out[] = $target;
            }
        }

        return $out;
    }

    /** @return array{nodes: array<int, array<string, mixed>>, edges: array<int, array{from:string,to:string}>, unresolved: array<string, array<int,string>>} */
    public function build(): array
    {
        $notes = MemoryRecord::query()->where('status', '!=', 'rejected')
            ->select('id', 'title', 'kind', 'scope', 'status', 'body')->orderBy('created_at')->orderBy('id')->get();

        $byTitle = [];
        foreach ($notes as $n) {
            $byTitle[mb_strtolower(trim($n->title))] ??= $n->id;
        }

        $edges = [];
        $unresolved = [];
        $degree = [];
        foreach ($notes as $n) {
            $seen = [];
            foreach (self::extract($n->body) as $target) {
                $key = mb_strtolower($target);
                if (isset($seen[$key])) {
                    continue;
                }
                $seen[$key] = true;
                $to = $byTitle[$key] ?? null;
                if ($to === null) {
                    $unresolved[$n->id][] = $target;
                } elseif ($to !== $n->id) {
                    $edges[] = ['from' => $n->id, 'to' => $to];
                    $degree[$n->id] = ($degree[$n->id] ?? 0) + 1;
                    $degree[$to] = ($degree[$to] ?? 0) + 1;
                }
            }
        }

        return [
            'nodes' => $notes->map(fn ($n) => [
                'id' => $n->id, 'title' => $n->title, 'kind' => $n->kind, 'scope' => $n->scope,
                'status' => $n->status, 'links' => $degree[$n->id] ?? 0,
            ])->all(),
            'edges' => $edges,
            'unresolved' => $unresolved,
        ];
    }
}
