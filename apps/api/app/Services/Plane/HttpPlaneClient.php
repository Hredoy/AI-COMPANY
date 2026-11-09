<?php

namespace App\Services\Plane;

use Illuminate\Support\Facades\Http;

/**
 * Plane REST client. UNVERIFIED against a live instance: paths follow Plane's "work-items" API naming and may need
 * adjusting (older versions use "issues"). Auth is the X-API-Key header; the key is read from configuration (env) per call.
 */
class HttpPlaneClient implements PlaneClient
{
    public function __construct(private string $baseUrl, private string $workspace, private string $apiKey)
    {
    }

    public function updateState(string $planeProjectId, string $planeWorkItemId, string $stateId): void
    {
        $this->request()->patch($this->path($planeProjectId, $planeWorkItemId), ['state' => $stateId])->throw();
    }

    public function addComment(string $planeProjectId, string $planeWorkItemId, string $text): void
    {
        $this->request()->post($this->path($planeProjectId, $planeWorkItemId).'comments/', ['comment_html' => '<p>'.e($text).'</p>'])->throw();
    }

    private function request()
    {
        return Http::withHeaders(['X-API-Key' => $this->apiKey])->acceptJson()->timeout(10);
    }

    private function path(string $project, string $item): string
    {
        return rtrim($this->baseUrl, '/')."/api/v1/workspaces/{$this->workspace}/projects/{$project}/work-items/{$item}/";
    }
}
