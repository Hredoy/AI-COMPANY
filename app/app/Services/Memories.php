<?php

namespace App\Services;

use App\Models\Document;
use App\Models\Event;
use App\Models\Memory;
use App\Models\Message;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

class Memories
{
    public const KINDS = ['identity', 'fact', 'preference'];

    public const DEPARTMENTS = ['finance', 'marketing', 'sales', 'legal'];

    private const STOP_WORDS = ['the', 'and', 'for', 'what', 'who', 'how', 'when', 'where', 'which', 'are', 'you', 'can', 'our', 'was', 'does', 'with', 'this', 'that', 'আমার', 'আমি', 'কি', 'কী', 'এই', 'একটা'];

    /** Saves what Emon typed or clicked. With $replaces, the old one is marked superseded and kept. */
    public static function save(array $data, ?Memory $replaces = null): Memory
    {
        return DB::transaction(function () use ($data, $replaces) {
            $memory = Memory::create($data + ['workspace_id' => Tenant::id(), 'pinned' => (bool) $replaces?->pinned, 'approved_at' => now()]);
            self::supersede($replaces, $memory);
            Audit::log('memory.saved', ['memory' => $memory->id, 'replaces' => $replaces?->id]);

            return $memory;
        });
    }

    /** Emon's click on a proposal. Only now is it used, and only now does it replace anything. */
    public static function approve(Memory $proposal): void
    {
        DB::transaction(function () use ($proposal) {
            $replaces = $proposal->replaces_id ? self::current()->find($proposal->replaces_id) : null;
            if ($proposal->merges_id) {
                // Both halves must still be current, or the merged sentence could bring back old facts.
                $other = self::current()->find($proposal->merges_id);
                abort_unless($replaces && $other, 409, 'One of the merged memories changed. Discard this.');
                self::supersede($other, $proposal);
            }
            $proposal->update(['approved_at' => now(), 'pinned' => (bool) $replaces?->pinned]);
            self::supersede($replaces, $proposal);
            Audit::log('memory.approved', ['memory' => $proposal->id, 'replaces' => $replaces?->id]);
        });
    }

    /** A nightly suggestion to make one memory out of two. It waits for a click like any proposal. */
    public static function proposeMerge(int $first, int $second, string $content): void
    {
        $pair = self::current()->whereKey([$first, $second])->orderBy('id')->get();
        $waiting = self::pending()->whereIn('replaces_id', [$first, $second])->exists();
        if (trim($content) === '' || $pair->count() !== 2 || $waiting || $pair[0]->department !== $pair[1]->department) {
            return;
        }
        Memory::create([
            'workspace_id' => Tenant::id(), 'content' => trim($content), 'replaces_id' => $pair[0]->id, 'merges_id' => $pair[1]->id,
            'kind' => $pair[0]->kind, 'importance' => $pair->max('importance'), 'department' => $pair[0]->department,
        ]);
    }

    public static function pending(): Builder
    {
        return Memory::whereNull('approved_at');
    }

    private static function supersede(?Memory $old, Memory $new): void
    {
        $old?->update(['superseded_at' => now(), 'superseded_by' => $new->id, 'pinned' => false]);
    }

    /**
     * Saves what JARVIS proposes, as waiting for approval. The quote check only drops proposals that
     * have nothing to do with the message; it cannot vouch for the wording, so Emon does.
     */
    public static function propose(mixed $proposals, Message $source): void
    {
        if (! is_array($proposals)) {
            return;
        }
        $plain = fn (string $text) => mb_strtolower(trim(preg_replace('/\s+/u', ' ', $text)));
        $said = $plain($source->text);

        foreach (array_slice($proposals, 0, 5) as $p) {
            if (! is_array($p) || ! is_string($p['content'] ?? null) || ! is_string($p['quote'] ?? null)) {
                continue;
            }
            $content = mb_substr(trim($p['content']), 0, 500);
            $quote = $plain($p['quote']);
            if ($content === '' || mb_strlen($quote) < 3 || ! str_contains($said, $quote)) {
                continue;
            }
            if (Memory::whereNull('superseded_at')->whereRaw('similarity(content, ?) > 0.9', [$content])->exists()) {
                continue;
            }
            $replaces = is_int($p['replaces'] ?? null) ? self::current()->find($p['replaces']) : null;
            Memory::create([
                'workspace_id' => Tenant::id(),
                'replaces_id' => $replaces?->id,
                'kind' => in_array($p['kind'] ?? null, self::KINDS, true) ? $p['kind'] : 'fact',
                'content' => $content,
                'keywords' => is_string($p['keywords'] ?? null) ? mb_substr($p['keywords'], 0, 500) : null,
                'importance' => max(1, min(5, (int) ($p['importance'] ?? 3))),
                'source_message_id' => $source->id,
            ]);
        }
    }

    public static function current(): Builder
    {
        return Memory::whereNull('superseded_at')->whereNotNull('approved_at');
    }

    /** Current facts and preferences, best first: 0.60 relevance, 0.25 importance, 0.15 recency. */
    /** Current memories for the whole company, plus the asking department's own. */
    public static function visible(?string $department = null): Builder
    {
        return self::current()->where(fn ($q) => $q->whereNull('department')->orWhere('department', $department));
    }

    public static function facts(string $query, ?string $department = null): Collection
    {
        // Facts do not fade with age; only events do.
        return self::ranked(self::visible($department)->where('kind', '!=', 'identity'), $query,
            "content || ' ' || coalesce(keywords, '')", 'importance / 5.0', '1')
            ->sortByDesc('pinned')->values();
    }

    public static function events(string $query): Collection
    {
        return self::ranked(Event::query(), $query, 'content', '0.6',
            'power(0.5, extract(epoch from (now() - created_at)) / (30 * 86400.0))')
            ->where('relevance', '>', 0)->values();
    }

    public static function reference(string $query): Collection
    {
        return self::ranked(Document::query(), $query, "name || ' ' || content", '0.6', '1')
            ->where('relevance', '>', 0)->values();
    }

    /** @return list<string> */
    public static function words(string $query): array
    {
        preg_match_all('/[\p{L}\p{M}\p{N}]{2,}/u', mb_strtolower($query), $found);

        return array_slice(array_values(array_diff(array_unique($found[0]), self::STOP_WORDS)), 0, 40);
    }

    /** Keyword search: a word counts when a similar word is in the text, so endings and typos still match. */
    private static function ranked(Builder $rows, string $query, string $text, string $importance, string $recency): Collection
    {
        $hits = "(select count(*) from jsonb_array_elements_text(?::jsonb) w where word_similarity(w, $text) >= 0.5)";
        $rows = $rows->select('*')
            ->selectRaw("$hits as hits, $importance as weight, $recency as freshness", [json_encode(self::words($query), JSON_UNESCAPED_UNICODE)])
            ->orderByDesc('hits')->orderByDesc('id')->limit(200)->get();
        $most = max(1, (int) $rows->max('hits'));

        return $rows->each(function ($row) use ($most) {
            $row->relevance = $row->hits / $most;
            $row->score = 0.60 * $row->relevance + 0.25 * $row->weight + 0.15 * $row->freshness;
        })->sortByDesc('score')->values();
    }
}
