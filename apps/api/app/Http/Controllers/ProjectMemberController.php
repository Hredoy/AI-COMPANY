<?php

namespace App\Http\Controllers;

use App\Models\Employee;
use App\Models\Project;
use App\Models\ProjectMember;
use App\Services\Audit;
use App\Services\ProjectAccess;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;

class ProjectMemberController extends Controller
{
    public function put(Request $request, Project $project, Employee $employee): JsonResponse
    {
        $data = $request->validate(['role' => ['nullable', 'string', 'max:40']]);
        $m = ProjectMember::updateOrCreate(
            ['project_id' => $project->id, 'employee_id' => $employee->id],
            ['role' => $data['role'] ?? 'contributor'],
        );
        Audit::record('project.member.put', $project, 'allowed', ['employee' => $employee->employee_id, 'role' => $m->role]);

        return response()->json(['data' => $m]);
    }

    public function destroy(Project $project, Employee $employee): Response
    {
        ProjectMember::where('project_id', $project->id)->where('employee_id', $employee->id)->delete();
        Audit::record('project.member.remove', $project, 'allowed', ['employee' => $employee->employee_id]);

        return response()->noContent();
    }

    /** Returns the decision only, never project data. */
    public function access(Project $project, Employee $employee): JsonResponse
    {
        return response()->json(['allowed' => ProjectAccess::check($employee, $project)]);
    }
}
