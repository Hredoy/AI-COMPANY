<?php

namespace App\Services;

use Illuminate\Support\Collection;

class ReleaseBlocked extends InvalidTaskTransition
{
    /** @param Collection<int,\App\Models\Finding> $findings */
    public function __construct(string $message, public Collection $findings)
    {
        parent::__construct($message);
    }
}
