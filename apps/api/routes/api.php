<?php

use App\Http\Controllers\AuthController;
use App\Http\Controllers\AuditLogController;
use App\Http\Controllers\HealthController;
use App\Http\Controllers\MfaController;
use Illuminate\Support\Facades\Route;

Route::prefix('v1')->group(function () {
    Route::get('/health', HealthController::class);

    Route::prefix('auth')->group(function () {
        Route::post('/login', [AuthController::class, 'login'])->middleware('throttle:login');
        Route::middleware('auth:sanctum')->group(function () {
            Route::get('/me', [AuthController::class, 'me']);
            Route::post('/logout', [AuthController::class, 'logout']);
            Route::post('/mfa/enroll', [MfaController::class, 'enroll']);
            Route::post('/mfa/confirm', [MfaController::class, 'confirm']);
        });
    });

    Route::middleware('auth:sanctum')->group(function () {
        Route::get('/audit-logs', [AuditLogController::class, 'index'])->middleware('role:ceo,admin');
        Route::post('/_probe/write', fn () => response()->json(['ok' => true]))->middleware('role:ceo,admin,manager');
    });
});
