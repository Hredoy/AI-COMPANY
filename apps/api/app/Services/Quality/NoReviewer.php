<?php

namespace App\Services\Quality;

/** No independent QA employee is available to review the task. */
class NoReviewer extends \RuntimeException
{
}
