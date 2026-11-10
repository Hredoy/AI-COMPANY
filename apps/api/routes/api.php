<?php

use App\Http\Controllers\AttachmentController;
use App\Http\Controllers\AuthController;
use App\Http\Controllers\AuditLogController;
use App\Http\Controllers\BudgetController;
use App\Http\Controllers\ChatController;
use App\Http\Controllers\DepartmentController;
use App\Http\Controllers\EmployeeController;
use App\Http\Controllers\FindingController;
use App\Http\Controllers\PullRequestController;
use App\Http\Controllers\HealthController;
use App\Http\Controllers\HireController;
use App\Http\Controllers\InternalMeetingController;
use App\Http\Controllers\InternalRepositoryController;
use App\Http\Controllers\InternalSessionController;
use App\Http\Controllers\OfficeController;
use App\Http\Controllers\OfficeEventController;
use App\Http\Controllers\PlaneWebhookController;
use App\Http\Controllers\ProjectController;
use App\Http\Controllers\ProjectDependencyController;
use App\Http\Controllers\ProjectMemberController;
use App\Http\Controllers\SessionController;
use App\Http\Controllers\TaskController;
use App\Http\Controllers\WorktreeController;
use App\Http\Controllers\LlmController;
use App\Http\Controllers\MeetingController;
use App\Http\Controllers\MemoryController;
use App\Http\Controllers\CodeGraphController;
use App\Http\Controllers\PlaybookController;
use App\Http\Controllers\UsageController;
use App\Http\Controllers\MfaController;
use Illuminate\Support\Facades\Route;

Route::prefix('v1')->group(function () {
    Route::get('/health', HealthController::class);

    // Plane webhook: public but HMAC-signed over the raw body; an empty secret refuses everything.
    Route::post('/integrations/plane/webhook', [PlaneWebhookController::class, 'handle'])->middleware('throttle:300,1');

    Route::prefix('auth')->group(function () {
        Route::post('/login', [AuthController::class, 'login'])->middleware('throttle:login');
        Route::middleware('auth:sanctum')->group(function () {
            Route::get('/me', [AuthController::class, 'me']);
            Route::post('/logout', [AuthController::class, 'logout']);
            Route::post('/mfa/enroll', [MfaController::class, 'enroll']);
            Route::post('/mfa/confirm', [MfaController::class, 'confirm']);
        });
    });

    // Service-to-service only (worker-manager). Never proxied to the browser.
    Route::prefix('internal')->middleware('internal')->group(function () {
        Route::get('/repositories/{repository}', [InternalRepositoryController::class, 'show']);
        Route::post('/meetings/expire-stale', [InternalMeetingController::class, 'expireStale']);
        Route::get('/sessions', [InternalSessionController::class, 'index']);
        Route::post('/sessions', [InternalSessionController::class, 'store']);
        Route::post('/sessions/expire-leases', [InternalSessionController::class, 'expireLeases']);
        Route::post('/sessions/{session}/transition', [InternalSessionController::class, 'transition']);
        Route::post('/sessions/{session}/heartbeat', [InternalSessionController::class, 'heartbeat']);
        Route::post('/sessions/{session}/cost', [InternalSessionController::class, 'cost']);
        Route::post('/sessions/{session}/logs', [InternalSessionController::class, 'logs']);
        Route::post('/sessions/{session}/recovery', [InternalSessionController::class, 'recovery']);
    });

    Route::middleware('auth:sanctum')->group(function () {
        // LLMs screen: connection status, guided sign-in and live test of execution profiles (CEO and admin only).
        Route::middleware('role:ceo,admin')->prefix('llms')->group(function () {
            Route::get('/', [LlmController::class, 'index']);
            Route::post('/{id}/test', [LlmController::class, 'test'])->where('id', '[A-Za-z0-9._-]{1,64}')->middleware('throttle:6,1');
            Route::post('/{id}/login', [LlmController::class, 'login'])->where('id', '[A-Za-z0-9._-]{1,64}')->middleware('throttle:6,1');
            Route::get('/{id}/login', [LlmController::class, 'loginStatus'])->where('id', '[A-Za-z0-9._-]{1,64}');
        });
        Route::get('/departments', [DepartmentController::class, 'index']);
        Route::get('/projects', [ProjectController::class, 'index']);
        Route::get('/projects/{project}', [ProjectController::class, 'show']);
        Route::get('/projects/{project}/access/{employee}', [ProjectMemberController::class, 'access']);
        Route::get('/projects/{project}/dependencies', [ProjectDependencyController::class, 'index']);
        Route::get('/projects/{project}/budget', [BudgetController::class, 'show']);
        Route::get('/meetings', [MeetingController::class, 'index']);
        Route::get('/meetings/{meeting}', [MeetingController::class, 'show'])->whereUuid('meeting');
        Route::get('/projects/{project}/code/search', [CodeGraphController::class, 'search'])->whereUuid('project');
        Route::get('/playbooks', [PlaybookController::class, 'index']);
        Route::get('/playbooks/{playbook}', [PlaybookController::class, 'show'])->whereUuid('playbook');
        Route::get('/memory', [MemoryController::class, 'index']);
        Route::get('/memory/graph', [MemoryController::class, 'graph']);
        Route::get('/memory/{id}', [MemoryController::class, 'show']);
        Route::post('/memory', [MemoryController::class, 'store'])->middleware('role:ceo');
        Route::post('/memory/{id}/approve', [MemoryController::class, 'approve'])->middleware('role:ceo');
        Route::post('/memory/{id}/reject', [MemoryController::class, 'reject'])->middleware('role:ceo');
        Route::get('/conversations', [ChatController::class, 'index']);
        Route::get('/conversations/{conversation}/messages', [ChatController::class, 'messages'])->whereUuid('conversation');
        Route::get('/tasks', [TaskController::class, 'index']);
        Route::get('/tasks/{task}', [TaskController::class, 'show'])->whereUuid('task');
        Route::get('/tasks/{task}/attachments', [AttachmentController::class, 'indexTask'])->whereUuid('task');
        Route::get('/meetings/{meeting}/attachments', [AttachmentController::class, 'indexMeeting'])->whereUuid('meeting');
        Route::get('/attachments/{attachment}/download', [AttachmentController::class, 'download'])->whereUuid('attachment');
        Route::get('/tasks/{task}/findings', [FindingController::class, 'index'])->whereUuid('task');
        Route::get('/tasks/{task}/pull-requests', [PullRequestController::class, 'index'])->whereUuid('task');
        Route::get('/office/layout', [OfficeController::class, 'layout']);
        Route::get('/office/roster', [OfficeController::class, 'roster']);
        Route::get('/employees', [EmployeeController::class, 'index']);
        Route::get('/employees/{employee}', [EmployeeController::class, 'show']);
        Route::post('/employees/{employee}/prompt/{version}/approve', [EmployeeController::class, 'approvePrompt'])->middleware('role:ceo');
        Route::post('/meetings/{meeting}/report/approve', [MeetingController::class, 'approveReport'])->whereUuid('meeting')->middleware('role:ceo');
        Route::post('/meetings/{meeting}/report/reject', [MeetingController::class, 'rejectReport'])->whereUuid('meeting')->middleware('role:ceo');
        Route::post('/approvals/{approval}/approve', [HireController::class, 'approve'])->middleware('role:ceo');
        Route::post('/approvals/{approval}/reject', [HireController::class, 'reject'])->middleware('role:ceo');
        Route::middleware('role:ceo,admin')->group(function () {
            Route::put('/projects/{project}/members/{employee}', [ProjectMemberController::class, 'put']);
            Route::delete('/projects/{project}/members/{employee}', [ProjectMemberController::class, 'destroy']);
            Route::post('/office/events', [OfficeEventController::class, 'store']);
            Route::post('/repositories/{repository}/worktrees', [WorktreeController::class, 'acquire']);
            Route::delete('/worktrees/{lock}', [WorktreeController::class, 'release']);
            Route::put('/projects/{project}/budget', [BudgetController::class, 'set']);
            Route::post('/projects/{project}/budget/spend', [BudgetController::class, 'spend']);
            Route::post('/projects/{project}/dependencies', [ProjectDependencyController::class, 'store']);
            Route::delete('/projects/{project}/dependencies/{dependsOn}', [ProjectDependencyController::class, 'destroy']);
            Route::post('/projects', [ProjectController::class, 'store']);
            Route::patch('/projects/{project}', [ProjectController::class, 'update']);
            Route::post('/projects/{project}/repositories', [ProjectController::class, 'addRepository']);
            Route::post('/projects/{project}/environments', [ProjectController::class, 'addEnvironment']);
            Route::get('/approvals', [HireController::class, 'index']);
            Route::post('/employees/hire', [HireController::class, 'hire']);
            Route::patch('/employees/{employee}/prompt', [EmployeeController::class, 'proposePrompt']);
            Route::post('/departments', [DepartmentController::class, 'store']);
            Route::patch('/departments/{department}', [DepartmentController::class, 'update']);
            Route::patch('/employees/{employee}/manager', [EmployeeController::class, 'setManager']);
        });
        Route::middleware('role:ceo,admin,manager')->group(function () {
            Route::post('/projects/{project}/meetings', [MeetingController::class, 'store'])->whereUuid('project');
            Route::post('/meetings/{meeting}/start', [MeetingController::class, 'start'])->whereUuid('meeting');
            Route::post('/meetings/{meeting}/advance', [MeetingController::class, 'advance'])->whereUuid('meeting');
            Route::post('/meetings/{meeting}/retry', [MeetingController::class, 'retry'])->whereUuid('meeting');
            Route::post('/meetings/{meeting}/cancel', [MeetingController::class, 'cancel'])->whereUuid('meeting');
            Route::patch('/meetings/{meeting}/report', [MeetingController::class, 'editReport'])->whereUuid('meeting');
            Route::post('/employees/{code}/conversation', [ChatController::class, 'forEmployee'])->where('code', '[A-Z]+-[0-9]{3,}');
            Route::post('/conversations/{conversation}/messages', [ChatController::class, 'post'])->whereUuid('conversation');
            Route::post('/projects/{project}/tasks', [TaskController::class, 'store'])->whereUuid('project');
            Route::get('/usage', [UsageController::class, 'index']);
            Route::post('/projects/{project}/code/index', [CodeGraphController::class, 'index'])->whereUuid('project');
            Route::post('/playbooks', [PlaybookController::class, 'store']);
            Route::post('/playbooks/{playbook}/instantiate', [PlaybookController::class, 'instantiate'])->whereUuid('playbook');
            Route::delete('/playbooks/{playbook}', [PlaybookController::class, 'destroy'])->whereUuid('playbook');
            Route::post('/tasks/{task}/plan', [TaskController::class, 'plan'])->whereUuid('task');
            Route::post('/tasks/{task}/cancel', [TaskController::class, 'cancel'])->whereUuid('task');
            Route::post('/tasks/{task}/assign', [TaskController::class, 'assign'])->whereUuid('task');
            Route::post('/tasks/{task}/dispatch', [TaskController::class, 'dispatch'])->whereUuid('task');
            Route::post('/tasks/{task}/findings', [FindingController::class, 'store'])->whereUuid('task');
            Route::post('/findings/{finding}/fix', [FindingController::class, 'fix'])->whereUuid('finding');
            Route::post('/tasks/{task}/review', [FindingController::class, 'review'])->whereUuid('task');
            Route::post('/tasks/{task}/advance', [TaskController::class, 'advance'])->whereUuid('task');
            Route::post('/tasks/{task}/pull-requests', [PullRequestController::class, 'store'])->whereUuid('task');
            Route::post('/tasks/{task}/attachments', [AttachmentController::class, 'storeTask'])->whereUuid('task');
            Route::post('/meetings/{meeting}/attachments', [AttachmentController::class, 'storeMeeting'])->whereUuid('meeting');
            Route::delete('/attachments/{attachment}', [AttachmentController::class, 'destroy'])->whereUuid('attachment');
            Route::post('/pull-requests/{pr}/refresh', [PullRequestController::class, 'refresh'])->whereUuid('pr');
            Route::post('/pull-requests/{pr}/merge', [PullRequestController::class, 'merge'])->whereUuid('pr');
            Route::get('/sessions', [SessionController::class, 'index']);
            Route::get('/sessions/{session}/logs', [SessionController::class, 'logs']);
        });
        Route::post('/findings/{finding}/waive', [FindingController::class, 'waive'])->whereUuid('finding')->middleware('role:ceo');
        Route::post('/tasks/{task}/approve', [TaskController::class, 'approve'])->whereUuid('task')->middleware('role:ceo');
        Route::get('/audit-logs', [AuditLogController::class, 'index'])->middleware('role:ceo,admin');
        if (! app()->isProduction()) {
            Route::post('/_probe/write', fn () => response()->json(['ok' => true]))->middleware('role:ceo,admin,manager');
        }
    });
});
