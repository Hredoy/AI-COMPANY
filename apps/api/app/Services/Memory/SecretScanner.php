<?php

namespace App\Services\Memory;

final class SecretScanner
{
    private const MASK = '[REDACTED]';

    /**
     * @return array{0: string, 1: int} redacted text and number of masked secrets
     */
    public function redact(string $text): array
    {
        $count = 0;
        $patterns = [
            '/-----BEGIN [A-Z ]*PRIVATE KEY-----.*?(?:-----END [A-Z ]*PRIVATE KEY-----|\z)/s',
            '/\bsk-[A-Za-z0-9_\-]{10,}/',
            '/\bghp_[A-Za-z0-9]{20,}/',
            '/\bAKIA[0-9A-Z]{16}\b/',
            '/\bBearer\s+[A-Za-z0-9._~+\/=\-]{6,}/i',
            '/(?:password|secret|token|api[_-]?key)["\']?\s*[:=]\s*(?!\[REDACTED\])\S+/i',
        ];
        foreach ($patterns as $p) {
            $text = preg_replace($p, self::MASK, $text, -1, $n) ?? $text;
            $count += $n;
        }

        return [$text, $count];
    }
}
