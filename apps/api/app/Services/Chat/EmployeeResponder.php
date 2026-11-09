<?php

namespace App\Services\Chat;

use App\Models\Employee;

/** Produces one employee turn. Implementations must never claim `model` for text a model did not write. */
interface EmployeeResponder
{
    /**
     * @param  list<array{role: 'user'|'assistant', content: string}>  $messages  oldest first, ending with the message to answer
     * @param  'chat'|'meeting'|'report'  $kind
     * @param  array<string,mixed>  $ctx  extra facts for the turn (meeting goal, round, participants...)
     */
    public function reply(Employee $employee, string $system, array $messages, string $kind, array $ctx = []): Reply;
}
