<?php

namespace App\Services;

use App\Models\Employee;
use App\Models\Project;
use App\Models\ProjectMember;

/** Single place that decides whether an employee may touch a project. Denials are audited. */
class ProjectAccess
{
    public static function check(Employee $employee, Project $project): bool
    {
        $allowed = $employee->status === 'active'
            && ProjectMember::where('project_id', $project->id)->where('employee_id', $employee->id)->exists();

        if (! $allowed) {
            Audit::record('project.access.denied', $project, 'denied', ['employee' => $employee->employee_id, 'employee_status' => $employee->status]);
        }

        return $allowed;
    }
}
