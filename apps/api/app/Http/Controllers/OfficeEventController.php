<?php

namespace App\Http\Controllers;

use App\Models\Employee;
use App\Services\Audit;
use App\Services\EventPublisher;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class OfficeEventController extends Controller
{
    public function store(Request $request, EventPublisher $events): JsonResponse
    {
        if (! config('office.allow_manual_events')) {
            return response()->json(['error' => ['code' => 'manual_events_disabled', 'message' => 'Manual office events are disabled.']], 403);
        }
        $data = $request->validate([
            'type' => ['required', Rule::in(EventPublisher::TYPES)],
            'employee_id' => ['required', 'string', 'regex:/^[A-Z]+-\d{3,}$/'],
            'data' => ['nullable', 'array'],
        ]);
        $employee = Employee::where('employee_id', $data['employee_id'])->where('status', 'active')->first();
        if (! $employee) {
            throw ValidationException::withMessages(['employee_id' => 'Unknown or inactive employee.']);
        }
        // The caller may not choose the origin: manual events are always labelled as such.
        $payload = collect($data['data'] ?? [])->except('origin')->all();
        $id = $events->publish($data['type'], $employee->employee_id, $payload, 'manual');
        Audit::record('office.event.manual', $employee, 'allowed', ['type' => $data['type'], 'event_id' => $id]);

        return response()->json(['data' => ['id' => $id]], 201);
    }
}
