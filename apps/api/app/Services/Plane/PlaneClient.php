<?php

namespace App\Services\Plane;

/** The only way the platform talks to Plane. Failures throw; callers decide whether they matter. */
interface PlaneClient
{
    public function updateState(string $planeProjectId, string $planeWorkItemId, string $stateId): void;

    public function addComment(string $planeProjectId, string $planeWorkItemId, string $text): void;
}
