<?php

namespace App\Services\Memory;

use Illuminate\Http\JsonResponse;

/** The note file is missing or unreadable, so a decision cannot be applied without overwriting it. */
class NoteUnavailableException extends \RuntimeException
{
    /** The 409 the approval endpoints answer with. */
    public function toJsonResponse(): JsonResponse
    {
        return response()->json(['error' => ['code' => 'note_unavailable', 'message' => 'The note file is missing or unreadable; fix it in the vault first.']], 409);
    }
}
