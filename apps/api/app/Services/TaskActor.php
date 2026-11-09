<?php

namespace App\Services;

/** Who is moving a task. Agents (sessions) and the system are far more limited than people. */
final class TaskActor
{
    private function __construct(public readonly string $type, public readonly ?string $id)
    {
    }

    public static function user(string $role, string $id): self
    {
        return new self($role === 'ceo' ? 'ceo' : 'staff', $id);
    }

    public static function agent(string $employeeCode): self
    {
        return new self('agent', $employeeCode);
    }

    public static function system(): self
    {
        return new self('system', null);
    }
}
