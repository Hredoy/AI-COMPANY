<?php

namespace App\Services\Meetings;

/** Turns the facilitator's text into a validated report, or null. Strict: anything off means a draft a person must fix. */
final class ReportParser
{
    public const MAX_ITEMS = 10;

    public const MAX_DECISIONS = 20;

    public const MAX_LESSONS = 5;

    /** @return array{summary: string, decisions: list<string>, action_items: list<array{title: string, task_class: string}>}|null */
    public static function parse(string $text): ?array
    {
        $data = self::json($text);

        return is_array($data) ? self::normalise($data) : null;
    }

    /** Also used to validate a person's edit. @return array{summary: string, decisions: list<string>, action_items: list<array{title: string, task_class: string}>}|null */
    public static function normalise(array $data): ?array
    {
        $summary = $data['summary'] ?? null;
        $decisions = $data['decisions'] ?? [];
        $items = $data['action_items'] ?? [];
        if (! is_string($summary) || trim($summary) === '' || mb_strlen($summary) > 4000) {
            return null;
        }
        if (! is_array($decisions) || ! array_is_list($decisions) || count($decisions) > self::MAX_DECISIONS) {
            return null;
        }
        $outDecisions = [];
        foreach ($decisions as $d) {
            if (! is_string($d) || trim($d) === '' || mb_strlen($d) > 500) {
                return null;
            }
            $outDecisions[] = trim($d);
        }
        if (! is_array($items) || ! array_is_list($items) || count($items) > self::MAX_ITEMS) {
            return null;
        }
        $outItems = [];
        foreach ($items as $i) {
            $title = is_array($i) ? ($i['title'] ?? null) : null;
            $class = is_array($i) ? ($i['task_class'] ?? 'coding') : null;
            if (! is_string($title) || trim($title) === '' || mb_strlen($title) > 200 || ! in_array($class, ['coding', 'qa'], true)) {
                return null;
            }
            $outItems[] = ['title' => trim($title), 'task_class' => $class];
        }

        return ['summary' => trim($summary), 'decisions' => $outDecisions, 'action_items' => $outItems, 'lessons' => self::lessons($data['lessons'] ?? [])];
    }

    /** Optional and lenient: invalid entries are dropped, never fail the report. @return list<array{title: string, body: string, scope: string}> */
    private static function lessons(mixed $raw): array
    {
        $out = [];
        if (! is_array($raw)) {
            return [];
        }
        foreach ($raw as $l) {
            if (count($out) >= self::MAX_LESSONS) {
                break;
            }
            $title = is_array($l) ? ($l['title'] ?? null) : null;
            $body = is_array($l) ? ($l['body'] ?? null) : null;
            if (! is_string($title) || ! is_string($body) || trim($title) === '' || trim($body) === '') {
                continue;
            }
            $scope = ($l['scope'] ?? 'project') === 'org' ? 'org' : 'project';
            $out[] = ['title' => mb_substr(trim($title), 0, 120), 'body' => mb_substr(trim($body), 0, 1500), 'scope' => $scope];
        }

        return $out;
    }

    private static function json(string $text): mixed
    {
        $text = trim(preg_replace('/^\xEF\xBB\xBF/', '', $text));
        $direct = json_decode($text, true);
        if (is_array($direct)) {
            return $direct;
        }
        if (preg_match('/```(?:json)?\s*(\{.*\})\s*```/s', $text, $m)) {
            $fenced = json_decode($m[1], true);
            if (is_array($fenced)) {
                return $fenced;
            }
        }
        $a = strpos($text, '{');
        $b = strrpos($text, '}');
        if ($a !== false && $b !== false && $b > $a) {
            $slice = json_decode(substr($text, $a, $b - $a + 1), true);
            if (is_array($slice)) {
                return $slice;
            }
        }

        return null;
    }
}
