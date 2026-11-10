<?php

namespace App\Services\GitHub;

/** Used when no GitHub token is configured: every call throws GitHubUnavailable. */
class NullGitHubClient implements GitHubClient
{
    public function openPullRequest(string $fullName, string $head, string $base, string $title, string $body): array
    {
        throw new GitHubUnavailable('GitHub is not configured.');
    }

    public function getPullRequest(string $fullName, int $number): array
    {
        throw new GitHubUnavailable('GitHub is not configured.');
    }

    public function mergePullRequest(string $fullName, int $number, string $sha): array
    {
        throw new GitHubUnavailable('GitHub is not configured.');
    }
}
