<?php

return [
    // worker   = real model turns through the worker-manager (needs a working execution profile)
    // scripted = deterministic replies that are always labelled "simulated" (tests and demo mode)
    'responder' => env('CHAT_RESPONDER', 'worker'),

    // How long the API waits for one real turn.
    'turn_timeout_seconds' => (int) env('CHAT_TURN_TIMEOUT_SECONDS', 120),
];
