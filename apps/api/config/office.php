<?php

return [
    // Testing aid only: lets a CEO/admin inject events. States produced this way are badged "manual test" in the UI.
    'allow_manual_events' => (bool) env('OFFICE_ALLOW_MANUAL_EVENTS', false),

    // Redis stream consumed by the office-state service. Must match the service's OFFICE_STREAM.
    'stream' => env('OFFICE_STREAM', 'aico:events'),

    'stream_maxlen' => (int) env('OFFICE_STREAM_MAXLEN', 10000),
];
