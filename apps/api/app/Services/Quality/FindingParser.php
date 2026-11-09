<?php

namespace App\Services\Quality;

/**
 * Turns untrusted model text into finding specs. Only the JSON decides severity (allow-list, case-insensitive);
 * anything else is dropped. Never throws.
 */
final class FindingParser
{
    public const MAX = 20;

    public const SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'];

    /** @return list<array{severity:string,title:string,detail:string}> */
    public static function parse(string $text): array
    {
        return self::tryParse($text) ?? [];
    }

    /** @return list<array{severity:string,title:string,detail:string}>|null null when the text is not a findings document */
    public static function tryParse(string $text): ?array
    {
        $data = self::decode($text);
        if (! is_array($data)) {
            return null;
        }
        if (! array_is_list($data)) {
            if (! is_array($data['findings'] ?? null)) {
                return null;
            }
            $data = $data['findings'];
        }
        $out = [];
        foreach ($data as $item) {
            if (count($out) >= self::MAX) {
                break;
            }
            if (! is_array($item) || ! is_string($item['title'] ?? null) || ! is_string($item['severity'] ?? null)) {
                continue;
            }
            $sev = strtolower(trim($item['severity']));
            $title = self::line($item['title'], 160);
            if ($title === '' || ! in_array($sev, self::SEVERITIES, true)) {
                continue;
            }
            $detail = is_string($item['detail'] ?? null) ? $item['detail'] : '';
            $detail = preg_replace('/[^\P{Cc}\n]/u', ' ', $detail) ?? '';
            $out[] = ['severity' => $sev, 'title' => $title, 'detail' => mb_substr(trim($detail), 0, 2000)];
        }

        return $out;
    }

    private static function decode(string $text): mixed
    {
        $text = trim($text);
        if ($text === '') {
            return null;
        }
        $candidates = [];
        if (preg_match('/```(?:json)?\s*(.*?)```/si', $text, $m)) {
            $candidates[] = trim($m[1]);
        }
        $candidates[] = $text;
        foreach ($candidates as $c) {
            $d = json_decode($c, true, 16);
            if (is_array($d)) {
                return $d;
            }
        }

        return null;
    }

    private static function line(string $s, int $max): string
    {
        $s = preg_replace('/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/u', ' ', $s) ?? '';

        return mb_substr(trim($s), 0, $max);
    }
}
