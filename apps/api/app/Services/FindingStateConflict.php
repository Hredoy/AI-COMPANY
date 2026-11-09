<?php

namespace App\Services;

/** The finding is not in a state that allows the requested change. */
class FindingStateConflict extends \RuntimeException
{
}
