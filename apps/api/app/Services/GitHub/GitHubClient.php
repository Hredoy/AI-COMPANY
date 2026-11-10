<?php

namespace App\Services\GitHub;

interface GitHubClient
{
    /** @return array{number:int,url:string,head_sha:string} @throws GitHubError|GitHubUnavailable */
    public function openPullRequest(string $fullName, string $head, string $base, string $title, string $body): array;

    /** @return array{state:string,merged:bool,head_sha:string,url:string,base:string} state: open|closed; base: base branch ref @throws GitHubError|GitHubUnavailable */
    public function getPullRequest(string $fullName, int $number): array;

    /**
     * Merges only if GitHub's head equals $sha.
     *
     * @return array{merged:bool,sha:?string}
     *
     * @throws GitHubError|GitHubUnavailable
     */
    public function mergePullRequest(string $fullName, int $number, string $sha): array;
}
