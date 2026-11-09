<?php

namespace App\Services;

use App\Models\Employee;
use App\Models\Project;
use App\Models\ProjectRepository;
use App\Models\WorktreeLock;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Support\Facades\DB;

class WorktreeLocks
{
    public static function key(string $path): string
    {
        return rtrim(strtolower(str_replace('\\', '/', trim($path))), '/');
    }

    /** @throws AuthorizationException when the employee is not an active member of the repository's project */
    public function acquire(ProjectRepository $repo, string $path, Employee $employee, ?string $sessionRef = null): WorktreeLock
    {
        if (! ProjectAccess::check($employee, Project::findOrFail($repo->project_id))) {
            throw new AuthorizationException();
        }
        $key = self::key($path);

        return DB::transaction(function () use ($repo, $path, $key, $employee, $sessionRef) {
            DB::select('select pg_advisory_xact_lock(hashtext(?))', ['worktree:'.$repo->id]);
            $overlap = WorktreeLock::where('repository_id', $repo->id)->whereNull('released_at')
                ->where(fn ($q) => $q->where('path_key', $key)
                    ->orWhere('path_key', 'like', $key.'/%')
                    ->orWhereRaw("? like path_key || '/%'", [$key]))
                ->exists();
            if ($overlap) {
                throw new WorktreeBusy("Worktree path is already in use: $path");
            }
            $lock = WorktreeLock::create([
                'repository_id' => $repo->id, 'path' => $path, 'path_key' => $key,
                'holder_employee_id' => $employee->id, 'session_ref' => $sessionRef,
            ]);
            Audit::record('worktree.acquire', $repo->project, 'allowed', ['path' => $path, 'employee' => $employee->employee_id]);

            return $lock;
        });
    }

    public function release(WorktreeLock $lock): void
    {
        if ($lock->released_at === null) {
            WorktreeLock::whereKey($lock->id)->whereNull('released_at')->update(['released_at' => now()]);
            Audit::record('worktree.release', null, 'allowed', ['path' => $lock->path]);
        }
    }
}
