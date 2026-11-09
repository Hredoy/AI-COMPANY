<?php

return [
    // Shared secret for worker-manager -> API calls. Empty means every internal call is refused (fail closed).
    'internal_key' => env('INTERNAL_API_KEY', ''),

    'heartbeat_seconds' => (int) env('AGENT_HEARTBEAT_SECONDS', 30),
    'lease_seconds' => (int) env('AGENT_LEASE_SECONDS', 90),

    // Where the API reaches the worker-manager (loopback). Used to dispatch tasks; empty disables dispatch.
    'worker_manager_url' => env('AICO_WORKER_URL', 'http://127.0.0.1:15104'),
];
