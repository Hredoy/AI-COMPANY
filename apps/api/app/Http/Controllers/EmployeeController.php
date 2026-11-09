<?php

namespace App\Http\Controllers;

use App\Models\Employee;
use App\Services\Audit;
use App\Services\OrgGraph;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class EmployeeController extends Controller
{
    public function setManager(Request $request, Employee $employee): JsonResponse
    {
        $data = $request->validate(['manager_id' => ['nullable', 'uuid', 'exists:employees,id']]);
        OrgGraph::assertNoCycle($employee->id, $data['manager_id'] ?? null);
        $employee->update(['manager_id' => $data['manager_id'] ?? null]);
        Audit::record('employee.set_manager', $employee, 'allowed', $data);

        return response()->json(['data' => $employee]);
    }
}
