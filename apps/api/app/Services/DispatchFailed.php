<?php

namespace App\Services;

class DispatchFailed extends \RuntimeException
{
    public function __construct(string $message, public readonly int $httpStatus = 502, public readonly string $errorCode = 'worker_unavailable')
    {
        parent::__construct($message);
    }
}
