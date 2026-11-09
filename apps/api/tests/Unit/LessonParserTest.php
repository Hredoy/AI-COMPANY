<?php

namespace Tests\Unit;

use App\Services\Memory\LessonParser;
use PHPUnit\Framework\TestCase;

class LessonParserTest extends TestCase
{
    public function test_parses_a_block_with_scope_and_defaults_unknown_scope_to_project(): void
    {
        $text = "done\n```lesson\ntitle: Pin the node version\nscope: org\nUse .nvmrc.\nSecond line.\n```\n```lesson\ntitle: Other\nscope: galaxy\nbody here\n```";
        $out = LessonParser::fromText($text);
        $this->assertCount(2, $out);
        $this->assertSame(['title' => 'Pin the node version', 'body' => "Use .nvmrc.\nSecond line.", 'scope' => 'org'], $out[0]);
        $this->assertSame('project', $out[1]['scope']);
    }

    public function test_ignores_malformed_and_caps_three(): void
    {
        $blocks = [
            "```lesson\nno title line\nbody\n```",
            "```lesson\ntitle: \nbody\n```",
            "```lesson\ntitle: Empty body\n```",
        ];
        for ($i = 1; $i <= 5; $i++) {
            $blocks[] = "```lesson\ntitle: Good $i\nBody $i\n```";
        }
        $out = LessonParser::fromText(implode("\n", $blocks));
        $this->assertCount(3, $out);
        $this->assertSame('Good 1', $out[0]['title']);

        $long = LessonParser::fromText("```lesson\ntitle: ".str_repeat('t', 300)."\n".str_repeat('b', 3000)."\n```");
        $this->assertSame(120, mb_strlen($long[0]['title']));
        $this->assertSame(1500, mb_strlen($long[0]['body']));
        $this->assertSame([], LessonParser::fromText(''));
    }
}
