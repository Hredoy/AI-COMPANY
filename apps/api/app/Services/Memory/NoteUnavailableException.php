<?php

namespace App\Services\Memory;

/** The note file is missing or unreadable, so a decision cannot be applied without overwriting it. */
class NoteUnavailableException extends \RuntimeException {}
