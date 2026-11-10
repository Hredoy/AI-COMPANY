<?php

namespace App\Services\GitHub;

/** GitHub rejected the request. The message has already been redacted by the throwing client. */
class GitHubError extends \RuntimeException
{
    public function __construct(string $message, public readonly int $statusCode = 0)
    {
        parent::__construct($message, $statusCode);
    }
}
