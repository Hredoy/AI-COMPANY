<?php

namespace App\Http\Controllers;

use App\Models\Employee;
use App\Models\EmployeePrompt;
use App\Services\Audit;
use App\Services\OrgGraph;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class EmployeeController extends Controller
{
    public function index(): JsonResponse
    {
        return response()->json(['data' => Employee::with('department:id,key,name')->orderBy('employee_id')->get()]);
    }

    public function show(Request $request, Employee $employee): JsonResponse
    {
        $employee->load('department:id,key,name');
        // The system prompt steers an employee, so only people who manage the workforce may read it.
        $canSeePrompt = in_array($request->user()?->role, ['ceo', 'admin', 'manager'], true);
        $employee->setAttribute('active_prompt', $canSeePrompt ? EmployeePrompt::where('employee_id', $employee->id)->where('status', 'approved')->orderByDesc('version')->first() : null);

        return response()->json(['data' => $employee]);
    }

    public function setManager(Request $request, Employee $employee): JsonResponse
    {
        $data = $request->validate(['manager_id' => ['nullable', 'uuid', 'exists:employees,id']]);
        OrgGraph::assertNoCycle($employee->id, $data['manager_id'] ?? null);
        $employee->update(['manager_id' => $data['manager_id'] ?? null]);
        Audit::record('employee.set_manager', $employee, 'allowed', $data);

        return response()->json(['data' => $employee]);
    }

    public function proposePrompt(Request $request, Employee $employee): JsonResponse
    {
        $data = $request->validate(['prompt' => ['required', 'string', 'min:1', 'max:20000']]);
        $row = DB::transaction(function () use ($employee, $data, $request) {
            Employee::whereKey($employee->id)->lockForUpdate()->first();
            $next = (int) EmployeePrompt::where('employee_id', $employee->id)->max('version') + 1;

            return EmployeePrompt::create([
                'employee_id' => $employee->id, 'version' => $next, 'prompt' => $data['prompt'],
                'status' => 'proposed', 'proposed_by' => $request->user()->id,
            ]);
        });
        Audit::record('employee.prompt.propose', $employee, 'allowed', ['version' => $row->version]);

        return response()->json(['data' => $row], 201);
    }

    public function approvePrompt(Request $request, Employee $employee, int $version): JsonResponse
    {
        $row = DB::transaction(function () use ($employee, $version, $request) {
            Employee::whereKey($employee->id)->lockForUpdate()->first();
            $row = EmployeePrompt::where('employee_id', $employee->id)->where('version', $version)->first();
            abort_if(! $row, 404);
            if ($row->status !== 'proposed') {
                return null;
            }
            EmployeePrompt::where('employee_id', $employee->id)->where('status', 'approved')->update(['status' => 'superseded']);
            $row->update(['status' => 'approved', 'approved_by' => $request->user()->id]);

            return $row;
        });
        if (! $row) {
            return response()->json(['error' => ['code' => 'not_proposed', 'message' => 'Only a proposed version can be approved.']], 409);
        }
        Audit::record('employee.prompt.approve', $employee, 'allowed', ['version' => $version]);

        return response()->json(['data' => $row]);
    }
}
