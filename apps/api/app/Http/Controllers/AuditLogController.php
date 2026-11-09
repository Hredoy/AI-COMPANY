<?php

namespace App\Http\Controllers;

use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\DB;

class AuditLogController extends Controller
{
    public function index(): JsonResponse
    {
        return response()->json(['data' => DB::table('audit_logs')->orderByDesc('created_at')->limit(200)->get()]);
    }
}
