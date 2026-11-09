<?php

namespace App\Http\Controllers;

use App\Models\Department;
use App\Models\Employee;
use App\Services\Audit;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

class DepartmentController extends Controller
{
    public function index(): JsonResponse
    {
        return response()->json(['data' => Department::orderBy('name')->get()]);
    }

    public function store(Request $request): JsonResponse
    {
        $data = $request->validate([
            'key' => ['required', 'string', 'max:50', 'regex:/^[a-z0-9_-]+$/', 'unique:departments,key'],
            'name' => ['required', 'string', 'max:120'],
        ]);
        $d = Department::create($data + ['status' => 'active']);
        Audit::record('department.create', $d);

        return response()->json(['data' => $d], 201);
    }

    public function update(Request $request, Department $department): JsonResponse
    {
        $data = $request->validate([
            'name' => ['sometimes', 'string', 'max:120'],
            'status' => ['sometimes', Rule::in(['active', 'inactive'])],
        ]);
        if (($data['status'] ?? null) === 'inactive'
            && Employee::where('department_id', $department->id)->whereIn('status', ['active', 'pending'])->exists()) {
            return response()->json(['error' => ['code' => 'department_has_active_employees', 'message' => 'Move or deactivate its employees first.']], 409);
        }
        $department->update($data);
        Audit::record('department.update', $department, 'allowed', $data);

        return response()->json(['data' => $department]);
    }
}
