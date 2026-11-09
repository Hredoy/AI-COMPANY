<?php

namespace App\Http\Controllers;

use App\Services\Meetings\MeetingService;
use Illuminate\Http\JsonResponse;

/** Housekeeping the worker-manager triggers on a timer (internal key only). */
class InternalMeetingController extends Controller
{
    public function __construct(private MeetingService $meetings)
    {
    }

    public function expireStale(): JsonResponse
    {
        return response()->json(['data' => ['expired' => $this->meetings->expireStale((int) config('chat.meeting_stale_minutes', 90))]]);
    }
}
