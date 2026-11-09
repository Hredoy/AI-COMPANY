<?php

namespace App\Services\Plane;

/** Records calls; used by tests and available for offline scenarios. */
class FakePlaneClient implements PlaneClient
{
    /** @var list<array<int,string>> */
    public array $calls = [];

    public ?\Throwable $failWith = null;

    public function updateState(string $planeProjectId, string $planeWorkItemId, string $stateId): void
    {
        $this->maybeFail();
        $this->calls[] = ['updateState', $planeProjectId, $planeWorkItemId, $stateId];
    }

    public function addComment(string $planeProjectId, string $planeWorkItemId, string $text): void
    {
        $this->maybeFail();
        $this->calls[] = ['addComment', $planeProjectId, $planeWorkItemId, $text];
    }

    private function maybeFail(): void
    {
        if ($this->failWith) {
            throw $this->failWith;
        }
    }
}
