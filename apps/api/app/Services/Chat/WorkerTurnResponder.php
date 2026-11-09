<?php

namespace App\Services\Chat;

use App\Models\Employee;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Support\Facades\Http;

/**
 * Real replies: one tool-less model turn through the worker-manager (`POST /turns`), which borrows an execution
 * profile under the same limits as coding sessions. Anything that is not a model answer comes back as a failed
 * Reply with a reason a person can read; nothing is ever invented here.
 */
class WorkerTurnResponder implements EmployeeResponder
{
    public function reply(Employee $employee, string $system, array $messages, string $kind, array $ctx = []): Reply
    {
        $key = (string) config('agents.internal_key');
        $url = rtrim((string) config('agents.worker_manager_url'), '/');
        if ($key === '' || $url === '') {
            return Reply::failed('The worker-manager connection is not configured.');
        }
        $timeout = (int) config('chat.turn_timeout_seconds', 120);

        try {
            $res = Http::withHeaders(['X-Internal-Key' => $key])->acceptJson()->timeout($timeout + 15)->post("$url/turns", [
                'employee_id' => $employee->employee_id, 'system' => $system, 'messages' => $messages, 'kind' => $kind, 'timeout_ms' => $timeout * 1000,
            ]);
        } catch (ConnectionException) {
            return Reply::failed('The worker-manager is not reachable.');
        }

        if (! $res->successful()) {
            return Reply::failed($this->explain($res->status(), (array) $res->json()));
        }
        $text = trim((string) $res->json('text'));
        if ($text === '') {
            return Reply::failed('The model returned no text.');
        }

        return new Reply($text, $res->json('simulated') === true ? 'simulated' : 'model', max(0, (int) $res->json('cents')));
    }

    /** @param  array<string,mixed>  $body */
    private function explain(int $status, array $body): string
    {
        $reason = (string) ($body['reason'] ?? '');

        return match (true) {
            $status === 503 => 'No execution profile is free to answer right now.',
            $status === 504 => 'The model took too long to answer.',
            $status === 422 => (string) ($body['message'] ?? 'The worker-manager refused the request.'),
            $reason !== '' => "The runtime could not answer ($reason).",
            default => "The worker-manager answered HTTP $status.",
        };
    }
}
