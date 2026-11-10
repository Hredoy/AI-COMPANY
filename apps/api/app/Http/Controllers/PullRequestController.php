<?php

namespace App\Http\Controllers;

use App\Models\ProjectRepository;
use App\Models\PullRequest;
use App\Models\Task;
use App\Services\GitHub\GitHubError;
use App\Services\GitHub\GitHubUnavailable;
use App\Services\GitHub\PullRequestRefused;
use App\Services\GitHub\PullRequestService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class PullRequestController extends Controller
{
    public function __construct(private PullRequestService $prs)
    {
    }

    public function index(Task $task): JsonResponse
    {
        return response()->json(['data' => PullRequest::where('task_id', $task->id)->orderByDesc('created_at')->limit(50)->get()->map->toApi()->values()]);
    }

    public function store(Request $request, Task $task): JsonResponse
    {
        $d = $request->validate(['repository_id' => ['nullable', 'uuid']]);
        $repo = null;
        if (! empty($d['repository_id'])) {
            $repo = ProjectRepository::where('id', $d['repository_id'])->where('project_id', $task->project_id)->first();
            if (! $repo) {
                return response()->json(['error' => ['code' => 'validation_failed', 'message' => 'Repository does not belong to the task project.']], 422);
            }
        }

        return $this->guard(function () use ($task, $repo, $request) {
            $pr = $this->prs->open($task, $repo, $request->user());

            return response()->json(['data' => $pr->toApi()], $pr->wasRecentlyCreated ? 201 : 200);
        });
    }

    public function refresh(PullRequest $pr): JsonResponse
    {
        return $this->guard(fn () => response()->json(['data' => $this->prs->refresh($pr)->toApi()]));
    }

    public function merge(Request $request, PullRequest $pr): JsonResponse
    {
        return $this->guard(function () use ($pr, $request) {
            [$outcome, $result] = $this->prs->requestMerge($pr, $request->user());
            if ($outcome === 'merged') {
                return response()->json(['data' => $result->toApi()]);
            }

            return response()->json([
                'error' => ['code' => 'approval_required', 'message' => 'Merging into a protected branch needs CEO approval; a merge request is waiting.'],
                'data' => ['approval' => $result],
            ], 202);
        });
    }

    /** Maps pull request / merge failures to the API error shape. Messages are our own or already redacted by the GitHub client. */
    public static function guard(\Closure $fn): JsonResponse
    {
        try {
            return $fn();
        } catch (\App\Services\ReleaseBlocked $e) {
            return TaskController::conflict($e);
        } catch (PullRequestRefused $e) {
            return response()->json(['error' => ['code' => $e->errorCode, 'message' => $e->getMessage()]], $e->httpStatus);
        } catch (GitHubUnavailable $e) {
            // Messages of GitHubUnavailable are always our own constants (never upstream text).
            return response()->json(['error' => ['code' => 'github_unavailable', 'message' => $e->getMessage() ?: 'GitHub is not configured.']], 503);
        } catch (GitHubError $e) {
            return response()->json(['error' => ['code' => 'github_error', 'message' => $e->getMessage()]], 502);
        }
    }
}
