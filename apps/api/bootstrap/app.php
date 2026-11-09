<?php

use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;
use Illuminate\Http\Request;

return Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        web: __DIR__.'/../routes/web.php',
        api: __DIR__.'/../routes/api.php',
        commands: __DIR__.'/../routes/console.php',
        health: '/up',
    )
    ->withMiddleware(function (Middleware $middleware): void {
        $middleware->redirectGuestsTo(fn () => null); // API only: never redirect to a login page
        $middleware->alias(['role' => \App\Http\Middleware\RequireRole::class, 'internal' => \App\Http\Middleware\InternalKey::class]);
    })
    ->withExceptions(function (Exceptions $exceptions): void {
        $err = fn (string $code, string $msg, int $status, array $extra = []) => response()->json(['error' => array_filter(['code' => $code, 'message' => $msg, 'details' => $extra ?: null])], $status);
        $exceptions->render(fn (\Illuminate\Auth\AuthenticationException $e, Request $r) => $err('unauthenticated', 'Authentication required.', 401));
        $exceptions->render(fn (\Illuminate\Http\Exceptions\ThrottleRequestsException $e, Request $r) => $err('too_many_requests', 'Too many attempts. Try again later.', 429));
        $exceptions->render(fn (\Illuminate\Validation\ValidationException $e, Request $r) => $err('validation_failed', 'The given data was invalid.', 422, $e->errors()));
        $exceptions->render(fn (\Illuminate\Auth\Access\AuthorizationException $e, Request $r) => $err('forbidden', 'You are not allowed to do that.', 403));
        $exceptions->render(fn (\Symfony\Component\HttpKernel\Exception\AccessDeniedHttpException $e, Request $r) => $err('forbidden', 'You are not allowed to do that.', 403));
        $exceptions->render(fn (\Symfony\Component\HttpKernel\Exception\NotFoundHttpException $e, Request $r) => $err('not_found', 'Resource not found.', 404));
        $exceptions->shouldRenderJsonWhen(
            fn (Request $request) => $request->is('api/*') || $request->expectsJson(),
        );
    })->create();
