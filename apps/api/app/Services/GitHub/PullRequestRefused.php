<?php

namespace App\Services\GitHub;

/** A pull request action was refused; carries the API error code and HTTP status. */
class PullRequestRefused extends \RuntimeException
{
    public function __construct(public readonly string $errorCode, string $message, public readonly int $httpStatus = 409)
    {
        parent::__construct($message);
    }
}
