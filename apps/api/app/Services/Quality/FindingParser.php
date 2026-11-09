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
        return self::tryParse($text)['findings'];
    }

    /**
     * valid=false when the text is not a findings document at all; dropped counts items rejected or over the cap.
     *
     * @return array{findings: list<array{severity:string,title:string,detail:string}>, dropped: int, valid: bool}
     */
    public static function tryParse(string $text): array
    {
        $data = self::decode($text);
        if (! is_array($data)) {
            return ['findings' => [], 'dropped' => 0, 'valid' => false];
        }
        if (! array_is_list($data)) {
            if (! is_array($data['findings'] ?? null) || ! array_is_list($data['findings'])) {
                return ['findings' => [], 'dropped' => 0, 'valid' => false];
            }
            $data = $data['findings'];
        }
        $out = [];
        $dropped = 0;
        foreach ($data as $item) {
            $f = self::item($item);
            if ($f === null || count($out) >= self::MAX) {
                $dropped++;

                continue;
            }
            $out[] = $f;
        }

        return ['findings' => $out, 'dropped' => $dropped, 'valid' => true];
    }

    private static function item(mixed $item): ?array
    {
        if (! is_array($item) || ! is_string($item['title'] ?? null) || ! is_string($item['severity'] ?? null)) {
            return null;
        }
        $sev = strtolower(trim($item['severity']));
        $title = self::line($item['title'], 160);
        if ($title === '' || ! in_array($sev, self::SEVERITIES, true)) {
            return null;
        }
        $detail = is_string($item['detail'] ?? null) ? $item['detail'] : '';
        $detail = preg_replace('/[\p{Cf}\p{Zl}\p{Zp}]/u', '', $detail) ?? '';
        $detail = preg_replace('/[^\P{Cc}\n]/u', ' ', $detail) ?? '';

        return ['severity' => $sev, 'title' => $title, 'detail' => mb_substr(trim($detail), 0, 2000)];
    }

    private static function decode(string $text): mixed
    {
        $text = trim($text);
        if ($text === '') {
            return null;
        }
        $candidates = [];
        if (preg_match_all('/```(?:json)?\s*(.*?)```/si', $text, $m)) {
            foreach ($m[1] as $c) {
                $candidates[] = trim($c);
            }
        }
        $candidates[] = $text;
        foreach ($candidates as $c) {
            $d = json_decode($c, true, 16);
            if (is_array($d) && ($d !== [] || ! str_starts_with($c, '{'))) {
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
