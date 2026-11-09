<?php

return [
    // worker   = real model turns through the worker-manager (needs a working execution profile)
    // scripted = deterministic replies that are always labelled "simulated" (tests and demo mode)
    'responder' => env('CHAT_RESPONDER', 'worker'),

    // How long the API waits for one real turn.
    'turn_timeout_seconds' => (int) env('CHAT_TURN_TIMEOUT_SECONDS', 120),

    // A running meeting with no activity for this long is cancelled so nobody stays "in a meeting" forever.
    'meeting_stale_minutes' => (int) env('MEETING_STALE_MINUTES', 90),
];
