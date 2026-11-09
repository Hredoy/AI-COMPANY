<?php

/*
 * Plane stays the source of truth for tasks that originate there. Secrets come from the environment only.
 * The REST paths used by HttpPlaneClient are UNVERIFIED until a live Plane instance exists; the webhook format
 * (HMAC-SHA256 hex of the raw body in X-Plane-Signature, delivery_id, workitem.* events) follows Plane's docs.
 */
return [
    'base_url' => env('PLANE_BASE_URL', ''),
    'workspace_slug' => env('PLANE_WORKSPACE_SLUG', ''),
    'api_key' => env('PLANE_API_KEY', ''),

    // Empty = every webhook is refused (fail closed).
    'webhook_secret' => env('PLANE_WEBHOOK_SECRET', ''),

    // JSON object: Plane project id => platform project key, e.g. {"7c1e...":"ERP"}
    'project_map' => json_decode((string) env('PLANE_PROJECT_MAP', '{}'), true) ?: [],

    // JSON object: platform task status => Plane state id to move the work item to, e.g. {"assigned":"<state-uuid>"}
    'state_map' => json_decode((string) env('PLANE_STATE_MAP', '{}'), true) ?: [],
];
