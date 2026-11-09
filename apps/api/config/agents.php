<?php

return [
    // Shared secret for worker-manager -> API calls. Empty means every internal call is refused (fail closed).
    'internal_key' => env('INTERNAL_API_KEY', ''),

    'heartbeat_seconds' => (int) env('AGENT_HEARTBEAT_SECONDS', 30),
    'lease_seconds' => (int) env('AGENT_LEASE_SECONDS', 90),
];
