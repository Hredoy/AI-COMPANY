<?php

namespace App\Services\Plane;

/** Used when Plane is not configured: every call is a no-op so local work is never blocked. */
class NullPlaneClient implements PlaneClient
{
    public function updateState(string $planeProjectId, string $planeWorkItemId, string $stateId): void
    {
    }

    public function addComment(string $planeProjectId, string $planeWorkItemId, string $text): void
    {
    }
}
