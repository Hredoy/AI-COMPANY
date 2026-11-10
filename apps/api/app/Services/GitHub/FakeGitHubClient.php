<?php

namespace App\Services\GitHub;

/** Records calls; simulates GitHub's head-sha guard on merge. For tests and offline scenarios. */
class FakeGitHubClient implements GitHubClient
{
    /** @var list<array<int,mixed>> */
    public array $calls = [];

    public ?\Throwable $failWith = null;

    public string $headSha = 'fakesha1';

    public string $state = 'open';

    public bool $merged = false;

    public string $base = 'main';

    public int $number = 1;

    /** Test hook run after the simulated GitHub call succeeds, before it returns. */
    public ?\Closure $afterOpen = null;

    public function openPullRequest(string $fullName, string $head, string $base, string $title, string $body): array
    {
        $this->maybeFail();
        $this->calls[] = ['openPullRequest', $fullName, $head, $base, $title, $body];
        if ($this->afterOpen) {
            ($this->afterOpen)();
        }

        return ['number' => $this->number, 'url' => "https://github.com/{$fullName}/pull/{$this->number}", 'head_sha' => $this->headSha];
    }

    public function getPullRequest(string $fullName, int $number): array
    {
        $this->maybeFail();
        $this->calls[] = ['getPullRequest', $fullName, $number];

        return ['state' => $this->state, 'merged' => $this->merged, 'head_sha' => $this->headSha, 'url' => "https://github.com/{$fullName}/pull/{$number}", 'base' => $this->base];
    }

    public function mergePullRequest(string $fullName, int $number, string $sha): array
    {
        $this->maybeFail();
        $this->calls[] = ['mergePullRequest', $fullName, $number, $sha];
        if ($sha !== $this->headSha) {
            throw new GitHubError('Head branch was modified. Review and try the merge again.', 409);
        }
        $this->merged = true;
        $this->state = 'closed';

        return ['merged' => true, 'sha' => 'merge-'.$sha];
    }

    private function maybeFail(): void
    {
        if ($this->failWith) {
            throw $this->failWith;
        }
    }
}
