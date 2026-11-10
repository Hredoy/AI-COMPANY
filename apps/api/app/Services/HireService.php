<?php

namespace App\Services;

use App\Models\ApprovalRequest;
use App\Models\Department;
use App\Models\Employee;
use App\Models\EmployeePrompt;
use App\Models\EmployeeSkill;
use App\Models\EmployeeTemplate;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class HireService
{
    /** @return array{0: ApprovalRequest, 1: bool} request and whether it was newly created */
    public function propose(array $spec, User $by): array
    {
        $key = $spec['idempotency_key'] ?? null;
        if ($key && ($existing = ApprovalRequest::where('idempotency_key', $key)->first())) {
            return [$existing, false];
        }
        $template = EmployeeTemplate::where('key', $spec['template_key'])->first()
            ?? throw ValidationException::withMessages(['template_key' => 'Unknown employee template.']);
        $dept = Department::where('key', $template->department_key)->where('status', 'active')->first()
            ?? throw ValidationException::withMessages(['template_key' => 'The template\'s department does not exist or is inactive.']);

        try {
            return $this->create($spec, $by, $template, $dept, $key);
        } catch (\Illuminate\Database\QueryException $e) {
            // Another request with the same idempotency key committed first; this request's transaction rolled back whole.
            $winner = $key && (string) $e->getCode() === "23505" ? ApprovalRequest::where('idempotency_key', $key)->first() : null;
            if ($winner === null) {
                throw $e;
            }

            return [$winner, false];
        }
    }

    /** @return array{0: ApprovalRequest, 1: bool} */
    private function create(array $spec, User $by, EmployeeTemplate $template, Department $dept, ?string $key): array
    {
        return DB::transaction(function () use ($spec, $by, $template, $dept, $key) {
            $employeeId = EmployeeIdGenerator::next($template->id_prefix);
            $employee = Employee::create([
                'employee_id' => $employeeId,
                'name' => $spec['name'] ?? 'Pending hire '.$employeeId,
                'role' => $template->role,
                'department_id' => $dept->id,
                'seniority' => $spec['seniority'] ?? $template->default_seniority,
                'status' => 'pending',
                'template_id' => $template->id,
                'manager_id' => $spec['manager_id'] ?? null,
            ]);
            if ($employee->manager_id) {
                OrgGraph::assertNoCycle($employee->id, $employee->manager_id);
            }
            EmployeePrompt::create(['employee_id' => $employee->id, 'version' => 1, 'prompt' => $template->system_prompt, 'status' => 'proposed', 'proposed_by' => $by->id]);
            foreach ($template->default_skills as $skill) {
                EmployeeSkill::create(['employee_id' => $employee->id, 'skill' => $skill]);
            }
            $req = ApprovalRequest::create([
                'type' => 'hire',
                'status' => 'pending',
                'subject_id' => $employee->id,
                'requested_by' => $by->id,
                'requested_by_type' => 'user',
                'idempotency_key' => $key,
                'payload' => [
                    'employee_id' => $employeeId,
                    'role' => $template->role,
                    'department' => $dept->key,
                    'seniority' => $employee->seniority,
                    'job_description' => $template->job_description,
                    'skills' => $template->default_skills,
                    'tools' => $template->default_tools,
                    'kpis' => $template->kpis,
                    'model_profile' => $template->model_profile,
                    'permission_profile' => $template->permission_profile,
                    'est_monthly_cost_cents' => $template->est_monthly_cost_cents,
                    'instruction' => $spec['instruction'] ?? null,
                ],
            ]);
            Audit::record('hire.propose', $employee, 'allowed', ['approval_id' => $req->id], $by->id);

            return [$req, true];
        });
    }

    /** Idempotent: approving an already-approved request returns the same employee. Null => request not pending/approved. */
    public function approve(ApprovalRequest $request, User $ceo): ?Employee
    {
        return DB::transaction(function () use ($request, $ceo) {
            $req = ApprovalRequest::whereKey($request->id)->lockForUpdate()->first();
            $employee = Employee::findOrFail($req->subject_id);
            if ($req->status === 'approved') {
                return $employee;
            }
            if ($req->status !== 'pending') {
                return null;
            }
            $req->update(['status' => 'approved', 'decided_by' => $ceo->id, 'decided_at' => now()]);
            $employee->update(['status' => 'active']);
            EmployeePrompt::where('employee_id', $employee->id)->where('version', 1)->update(['status' => 'approved', 'approved_by' => $ceo->id]);
            Audit::record('hire.approve', $employee, 'allowed', ['approval_id' => $req->id], $ceo->id);

            return $employee;
        });
    }

    public function reject(ApprovalRequest $request, User $ceo): bool
    {
        return DB::transaction(function () use ($request, $ceo) {
            $req = ApprovalRequest::whereKey($request->id)->lockForUpdate()->first();
            if ($req->status !== 'pending') {
                return $req->status === 'rejected';
            }
            $req->update(['status' => 'rejected', 'decided_by' => $ceo->id, 'decided_at' => now()]);
            $employee = Employee::findOrFail($req->subject_id);
            $employee->update(['status' => 'inactive']);
            EmployeePrompt::where('employee_id', $employee->id)->where('status', 'proposed')->update(['status' => 'rejected']);
            Audit::record('hire.reject', $employee, 'allowed', ['approval_id' => $req->id], $ceo->id);

            return true;
        });
    }
}
