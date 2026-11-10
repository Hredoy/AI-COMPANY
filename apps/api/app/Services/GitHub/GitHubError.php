<?php

namespace App\Services\GitHub;

/** GitHub rejected the request. The message has already been redacted by the throwing client. */
class GitHubError extends \RuntimeException
{
    public function __construct(string $message, public readonly int $statusCode = 0)
    {
        parent::__construct($message, $statusCode);
    }

    /** No answer (connection failure/timeout, status 0) or a server error (5xx): GitHub may or may not have acted. */
    public function isAmbiguous(): bool
    {
        return $this->statusCode === 0 || $this->statusCode >= 500;
    }
}
