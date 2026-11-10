<?php

namespace App\Http\Controllers;

use App\Services\UsageReport;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class UsageController extends Controller
{
    public function index(Request $request, UsageReport $report): JsonResponse
    {
        $d = $request->validate(['from' => ['nullable', 'date_format:Y-m-d'], 'to' => ['nullable', 'date_format:Y-m-d']]);
        $to = $d['to'] ?? gmdate('Y-m-d');
        $from = $d['from'] ?? gmdate('Y-m-d', strtotime($to.' -29 days'));
        $days = (strtotime($to) - strtotime($from)) / 86400;
        if ($days < 0 || $days > 365) {
            return response()->json(['error' => ['code' => 'validation_failed', 'message' => 'The range must run forward and cover at most 366 days.', 'details' => ['from' => ['Invalid range.']]]], 422);
        }

        return response()->json($report->between($from, $to));
    }
}
