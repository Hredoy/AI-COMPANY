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

    public function test_clean_text_untouched(): void
    {
        $this->assertSame(['plain text, tokens are fine', 0], (new SecretScanner)->redact('plain text, tokens are fine'));
    }
}
