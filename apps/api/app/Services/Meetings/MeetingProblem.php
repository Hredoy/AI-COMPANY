<?php

namespace App\Services\Meetings;

/** A refusal the caller should see: a stable code and the HTTP status that goes with it. */
class MeetingProblem extends \RuntimeException
{
    public function __construct(string $message, public readonly string $errorCode, public readonly int $httpStatus = 409)
    {
        parent::__construct($message);
    }
}
