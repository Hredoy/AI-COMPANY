<?php

namespace App\Services\Llm;

use RuntimeException;

/** A worker-manager call that did not succeed, already translated to a stable code and an HTTP status for the browser. */
class WorkerFailure extends RuntimeException
{
    public function __construct(public readonly int $status, public readonly string $errorCode, string $message)
    {
        parent::__construct($message);
    }
}
