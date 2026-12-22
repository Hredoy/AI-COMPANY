<?php

use App\Http\Controllers\AuthController;
use App\Http\Controllers\CompanyController as Company;
use App\Http\Controllers\MemoryController;
use App\Http\Controllers\SkillController;
use App\Http\Middleware\SetWorkspace;
use Illuminate\Support\Facades\Route;

Route::view('/', 'app')->name('login');

Route::prefix('api')->group(function () {
    Route::middleware('throttle:10,1')->group(function () {
        Route::post('login', [AuthController::class, 'login']);
        Route::post('otp', [AuthController::class, 'otp']);
    });

    Route::middleware(['auth', SetWorkspace::class])->group(function () {
        Route::post('logout', [AuthController::class, 'logout']);
        Route::get('state', [Company::class, 'state']);
        Route::get('queue/health', [Company::class, 'queueHealth']);
        Route::controller(MemoryController::class)->group(function () {
            Route::get('memory', 'index');
            Route::post('memory', 'store');
            Route::post('memory/{memory}', 'correct')->whereNumber('memory');
            Route::post('memory/{memory}/pin', 'pin');
            Route::post('memory/{memory}/approve', 'approve');
            Route::post('memory/{memory}/delete', 'destroy');
            Route::post('documents', 'upload');
            Route::post('documents/delete', 'removeDocument');
        });
        Route::controller(SkillController::class)->group(function () {
            Route::get('skills', 'index');
            Route::post('skills/{skill}/versions', 'store')->whereAlpha('skill');
            Route::post('skills/{skill}/rollback', 'rollback')->whereAlpha('skill');
            Route::post('skill-versions/{version}/test', 'test');
            Route::post('skill-versions/{version}/approve', 'approve');
        });
        Route::post('specialists/{specialist}/approve', [Company::class, 'approveSpecialist']);
        Route::post('specialists/{specialist}/discard', [Company::class, 'discardSpecialist']);
        Route::get('computer', [Company::class, 'computer']);
        Route::post('computer', [Company::class, 'computerStore']);
        Route::post('computer/{task}/stop', [Company::class, 'computerStop']);
        Route::post('chat', [Company::class, 'chat']);
        Route::post('voice', [Company::class, 'voice']);
        Route::post('voice/test', [Company::class, 'testSpeech']);
        Route::get('messages/{message}/speech', [Company::class, 'speech']);
        Route::post('tasks/{task}/run', [Company::class, 'run']);
        Route::post('tasks/{task}/team', [Company::class, 'team']);
        Route::post('actions/{action}/approve', [Company::class, 'approve']);
        Route::post('actions/{action}/reject', [Company::class, 'reject']);
        Route::get('runs/{run}/events', [Company::class, 'events']);
        Route::get('runs/{run}', [Company::class, 'showRun'])->whereNumber('run');
        Route::post('runs/{run}/stop', [Company::class, 'stop']);
        Route::post('kill', [Company::class, 'kill']);
        Route::post('resume', [Company::class, 'resume']);
        Route::post('profiles/{profile}/default', [Company::class, 'makeDefault']);
    });
});

Route::view('/{page}', 'app')->where('page', 'payel|overview|chat|tasks|runs|approvals|specialists|skills|computer|memory|settings');
