<?php

namespace App\Services\Memory;

/** Extracts fenced ```lesson blocks from free text (session logs). Lenient about junk, strict about shape. */
final class LessonParser
{
    public const MAX = 3;

    public const TITLE_MAX = 120;

    public const BODY_MAX = 1500;

    /** @return array<int, array{title: string, body: string, scope: string}> */
    public static function fromText(string $text): array
    {
        $out = [];
        if (! preg_match_all('/```lesson[ \t]*\r?\n(.*?)\r?\n?```/s', $text, $m)) {
            return [];
        }
        foreach ($m[1] as $block) {
            $lines = preg_split('/\r?\n/', trim($block)) ?: [];
            if (! preg_match('/^title[ \t]*:[ \t]*(.+)$/i', $lines[0] ?? '', $t)) {
                continue;
            }
            $title = trim($t[1]);
            array_shift($lines);
            $scope = 'project';
            if (isset($lines[0]) && preg_match('/^scope[ \t]*:[ \t]*(\S+)[ \t]*$/i', $lines[0], $s)) {
                $scope = strtolower($s[1]) === 'org' ? 'org' : 'project';
                array_shift($lines);
            }
            $body = trim(implode("\n", $lines));
            if ($title === '' || $body === '') {
                continue;
            }
            $out[] = ['title' => mb_substr($title, 0, self::TITLE_MAX), 'body' => mb_substr($body, 0, self::BODY_MAX), 'scope' => $scope];
            if (count($out) >= self::MAX) {
                break;
            }
        }

        return $out;
    }
}
