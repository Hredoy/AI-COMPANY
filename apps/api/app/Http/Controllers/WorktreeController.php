<?php

namespace App\Http\Controllers;

use App\Models\Employee;
use App\Models\ProjectRepository;
use App\Models\WorktreeLock;
use App\Services\WorktreeBusy;
use App\Services\WorktreeLocks;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;

class WorktreeController extends Controller
{
    public function __construct(private WorktreeLocks $locks)
    {
    }

    public function acquire(Request $request, ProjectRepository $repository): JsonResponse
    {
        $data = $request->validate([
            'path' => ['required', 'string', 'min:1', 'max:500'],
            'employee_id' => ['required', 'uuid', 'exists:employees,id'],
            'session_ref' => ['nullable', 'string', 'max:120'],
        ]);
        try {
            $lock = $this->locks->acquire($repository, $data['path'], Employee::findOrFail($data['employee_id']), $data['session_ref'] ?? null);
        } catch (WorktreeBusy $e) {
            return response()->json(['error' => ['code' => 'worktree_busy', 'message' => $e->getMessage()]], 409);
        }

        return response()->json(['data' => $lock], 201);
    }

    public function release(WorktreeLock $lock): Response
    {
        $this->locks->release($lock);

        return response()->noContent();
    }
}
