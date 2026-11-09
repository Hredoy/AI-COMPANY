<?php

namespace App\Http\Controllers;

use App\Models\Employee;
use App\Models\OfficeRoom;
use Illuminate\Http\JsonResponse;

class OfficeController extends Controller
{
    public function layout(): JsonResponse
    {
        $rooms = OfficeRoom::with(['workstations', 'department:id,key'])->orderBy('key')->get()->map(fn (OfficeRoom $r) => [
            'key' => $r->key, 'name' => $r->name, 'kind' => $r->kind, 'accent' => $r->accent, 'bounds' => $r->bounds,
            'department_key' => $r->department?->key,
            'workstations' => $r->workstations->map(fn ($w) => ['slot' => $w->slot, 'position' => $w->position, 'employee_id' => $w->employee_id])->values(),
        ]);

        return response()->json(['data' => ['rooms' => $rooms]]);
    }

    public function roster(): JsonResponse
    {
        $employees = Employee::where('status', 'active')
            ->with(['department:id,key', 'avatar'])->orderBy('employee_id')->get();
        $desks = \App\Models\Workstation::with('room:id,key')->whereIn('employee_id', $employees->pluck('id'))->get()->keyBy('employee_id');

        return response()->json(['data' => $employees->map(fn (Employee $e) => [
            'employee_id' => $e->employee_id,
            'name' => $e->name,
            'role' => $e->role,
            'department_key' => $e->department->key,
            'avatar' => $e->avatar?->params,
            'workstation' => ($d = $desks->get($e->id)) ? ['room_key' => $d->room->key, 'slot' => $d->slot] : null,
            // Placeholder until real events exist (Phase 4): never "working"/"completed".
            'status' => 'simulated',
        ])->values()]);
    }
}
