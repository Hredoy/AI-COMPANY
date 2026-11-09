<?php

return [
    // Root of the Obsidian-compatible vault (plain markdown). Gitignored by default.
    'vault_path' => env('AICO_VAULT_PATH') ?: base_path('../../vault'),

    // Notes injected into one prompt, and the hard character cap for the whole block.
    'retrieval_limit' => 5,
    'prompt_char_cap' => 4000,

    // Retrieval re-syncs the vault into the index at most this often.
    'sync_ttl_seconds' => 10,

    // How long a capture, an approval decision or memory:reindex waits for a running vault sync.
    'lock_wait_seconds' => 5,
];
