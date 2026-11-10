<?php

return [
    // Per file, per task or meeting, and per dispatch to an agent.
    'max_bytes' => (int) env('ATTACHMENT_MAX_BYTES', 10 * 1024 * 1024),
    'max_per_target' => (int) env('ATTACHMENT_MAX_PER_TARGET', 10),
    'max_dispatch_bytes' => (int) env('ATTACHMENT_MAX_DISPATCH_BYTES', 25 * 1024 * 1024),

    // Meeting turns are tool-less: only text is read in, capped so a prompt stays small.
    'meeting_file_chars' => 20000,
    'meeting_total_chars' => 60000,

    // Allowed by extension AND by what the content really is (see AttachmentService). Anything else is refused:
    // html and svg can carry script, archives and executables are never useful to an agent.
    'types' => [
        'txt' => 'text', 'md' => 'text', 'markdown' => 'text', 'json' => 'text', 'csv' => 'text', 'tsv' => 'text',
        'log' => 'text', 'yml' => 'text', 'yaml' => 'text', 'xml' => 'text', 'sql' => 'text',
        'png' => 'image', 'jpg' => 'image', 'jpeg' => 'image', 'gif' => 'image', 'webp' => 'image',
        'pdf' => 'pdf',
    ],
    'image_mimes' => ['png' => 'image/png', 'jpg' => 'image/jpeg', 'jpeg' => 'image/jpeg', 'gif' => 'image/gif', 'webp' => 'image/webp'],

    'closed_task_statuses' => ['done', 'cancelled'],
    'closed_meeting_statuses' => ['completed', 'cancelled'],
];
