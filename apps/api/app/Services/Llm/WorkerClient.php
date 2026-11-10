<?php

namespace App\Services\Llm;

use Illuminate\Http\Client\ConnectionException;
use Illuminate\Support\Facades\Http;

/** Loopback calls to the worker-manager's profile endpoints with the internal key. Errors become WorkerFailure with fixed messages. */
class WorkerClient
{
    private const MESSAGES = [
        'busy' => 'Another test is running. Wait for it to finish.',
        'cooling' => 'This connection is cooling down after a rate limit. Try again later.',
        'timeout' => 'The model took too long to answer.',
        'auth' => 'The provider rejected the login or key.',
        'not_found' => 'Unknown connection.',
        'not_subscription' => 'Signing in is only for subscription connections. API-key connections use an environment variable.',
        'already_running' => 'A sign-in is already running for this connection.',
    ];

    /** @return array<string,mixed> */
    public function get(string $path, int $timeout = 60): array
    {
        return $this->send('get', $path, $timeout);
    }

    /** @return array<string,mixed> */
    public function post(string $path, int $timeout = 60): array
    {
        return $this->send('post', $path, $timeout);
    }

    /** @return array<string,mixed> */
    private function send(string $method, string $path, int $timeout): array
    {
        $key = (string) config('agents.internal_key');
        $url = rtrim((string) config('agents.worker_manager_url'), '/');
        if ($key === '' || $url === '') {
            throw new WorkerFailure(502, 'worker_not_configured', 'The worker-manager connection is not configured.');
        }
        try {
            $res = Http::withHeaders(['X-Internal-Key' => $key])->acceptJson()->timeout($timeout)->{$method}($url.$path);
        } catch (ConnectionException) {
            throw new WorkerFailure(502, 'worker_unreachable', 'The worker-manager is not reachable. Start the stack and try again.');
        }
        if ($res->successful()) {
            return (array) $res->json();
        }

        $body = (array) $res->json();
        if ($res->status() === 401) {
            throw new WorkerFailure(502, 'worker_auth', 'The worker-manager rejected the internal key.');
        }
        $reason = (string) ($body['reason'] ?? '');
        $code = preg_match('/^[a-z_]{2,40}$/', $reason) ? $reason : match ($res->status()) {
            404 => 'not_found', 422 => 'invalid', 504 => 'timeout', default => 'worker_error',
        };
        $status = in_array($res->status(), [404, 409, 422, 504], true) ? $res->status() : 502;

        throw new WorkerFailure($status, $code, self::MESSAGES[$code] ?? "The runtime could not complete this ($code).");
    }
}
