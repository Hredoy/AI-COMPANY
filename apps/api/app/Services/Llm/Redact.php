<?php

namespace App\Services\Llm;

/** Defence in depth: free text from the worker-manager is scrubbed of anything that looks like a credential before it reaches a browser. */
final class Redact
{
    public static function text(string $s): string
    {
        $s = preg_replace('/Bearer\s+[A-Za-z0-9._~+\/=-]+/i', 'Bearer [redacted]', $s) ?? $s;
        $s = preg_replace('/\bsk-[A-Za-z0-9_-]{8,}/', '[redacted]', $s) ?? $s;
        $s = preg_replace('/\b[A-Za-z0-9_-]{32,}\b/', '[redacted]', $s) ?? $s;

        return $s;
    }
}
