<?php

namespace Tests\Unit;

use App\Services\Memory\SecretScanner;
use PHPUnit\Framework\TestCase;

class SecretScannerTest extends TestCase
{
    public function test_redacts_token_and_sk_key(): void
    {
        [$out, $n] = (new SecretScanner)->redact('token=abc123 and sk-ABCDEF1234567890XYZ');
        $this->assertStringNotContainsString('abc123', $out);
        $this->assertStringNotContainsString('sk-ABCDEF', $out);
        $this->assertSame(2, $n);
        $this->assertStringContainsString('[REDACTED]', $out);
    }

    public function test_other_patterns(): void
    {
        $s = new SecretScanner;
        $pem = "-----BEGIN RSA PRIVATE KEY-----\nMIIabc\n-----END RSA PRIVATE KEY-----";
        foreach ([
            'ghp_abcdefghijklmnopqrstuvwxyz0123456789',
            'AKIAABCDEFGHIJKLMNOP',
            'Authorization: Bearer abc.def-123',
            'password: hunter2',
            'API_KEY = zzz999',
            $pem,
        ] as $secret) {
            [$out, $n] = $s->redact("before $secret after");
            $this->assertSame(1, $n, $secret);
            $this->assertStringContainsString('before', $out);
            $this->assertStringContainsString('after', $out);
        }
        [$out] = $s->redact("x $pem y");
        $this->assertStringNotContainsString('MIIabc', $out);
    }

    public function test_prefixed_and_quoted_keyword_forms(): void
    {
        $s = new SecretScanner;
        foreach (['DB_PASSWORD=hunter2', 'access_token=abc', 'client_secret=zz', 'GITHUB_TOKEN=x', '{"password": "x"}', 'api-key: x', 'apikey=x'] as $secret) {
            [$out, $n] = $s->redact($secret);
            $this->assertSame(1, $n, $secret);
            $this->assertStringContainsString('[REDACTED]', $out, $secret);
            $this->assertDoesNotMatchRegularExpression('/hunter2|=abc|=zz|=x\b|: ?"?x/', $out, $secret);
        }
    }

    public function test_nested_matches_count_once(): void
    {
        $s = new SecretScanner;
        $this->assertSame(1, $s->redact('token: Bearer abc123def')[1]);
        $this->assertSame(1, $s->redact('api_key=sk-ABCDEF1234567890XYZ')[1]);
    }

    public function test_clean_text_untouched(): void
    {
        $this->assertSame(['plain text, tokens are fine', 0], (new SecretScanner)->redact('plain text, tokens are fine'));
    }
}
