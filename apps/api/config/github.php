<?php

/* GitHub is optional: without a token every call throws GitHubUnavailable. The token comes from the environment only. */
return [
    'token' => env('AICO_GITHUB_TOKEN', ''),
    'api_url' => env('AICO_GITHUB_API_URL', 'https://api.github.com'),
];
