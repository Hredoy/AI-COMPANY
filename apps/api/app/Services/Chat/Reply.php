<?php

namespace App\Services\Chat;

/** What an employee said, where it came from, what it cost. `error` set means no reply was produced. */
final class Reply
{
    public function __construct(
        public readonly string $text,
        /** 'model' (a real model produced it) or 'simulated' (scripted; never presented as model output) */
        public readonly string $source,
        public readonly int $cents = 0,
        public readonly ?string $error = null,
    ) {
    }

    public static function failed(string $error): self
    {
        return new self('', 'model', 0, mb_substr($error, 0, 300));
    }

    public function ok(): bool
    {
        return $this->error === null;
    }
}
