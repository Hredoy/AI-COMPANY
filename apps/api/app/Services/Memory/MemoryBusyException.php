<?php

namespace App\Services\Memory;

use Illuminate\Http\JsonResponse;

/**
 * A vault sync held the vault/index lock past the wait, so the decision was not applied. Extends
 * NoteUnavailableException so any caller that already refuses an unavailable note refuses this too (409).
 */
class MemoryBusyException extends NoteUnavailableException
{
    public function toJsonResponse(): JsonResponse
    {
        return response()->json(['error' => ['code' => 'memory_busy', 'message' => 'The vault is being re-indexed; try again in a moment.']], 409);
    }
}
