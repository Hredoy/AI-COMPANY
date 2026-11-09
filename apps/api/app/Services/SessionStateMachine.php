<?php

namespace App\Services;

class SessionStateMachine
{
    public const TERMINAL = ['completed', 'failed', 'stopped'];

    public const ACTIVE = ['starting', 'running', 'waiting', 'blocked'];

    /** from => allowed targets */
    private const MAP = [
        'starting' => ['running', 'failed'],
        'running' => ['waiting', 'blocked', 'completed', 'failed', 'interrupted'],
        'waiting' => ['running', 'completed', 'failed', 'interrupted'],
        'blocked' => ['running', 'completed', 'failed', 'interrupted'],
        'interrupted' => ['running', 'failed', 'stopped'],
        'completed' => [],
        'failed' => [],
        'stopped' => [],
    ];

    public static function can(string $from, string $to): bool
    {
        return in_array($to, self::MAP[$from] ?? [], true);
    }

    public static function isTerminal(string $status): bool
    {
        return in_array($status, self::TERMINAL, true);
    }

    /** The office event that truthfully describes an accepted transition (stopped has no own event: it is a failure with reason). */
    public static function eventFor(string $from, string $to): string
    {
        return match (true) {
            $to === 'running' && $from === 'starting' => 'employee.session.started',
            $to === 'running' && $from === 'blocked' => 'employee.task.unblocked',
            $to === 'running' => 'employee.session.recovered', // from waiting or interrupted
            $to === 'waiting' => 'employee.session.waiting',
            $to === 'blocked' => 'employee.task.blocked',
            $to === 'completed' => 'employee.session.completed',
            $to === 'interrupted' => 'employee.session.interrupted',
            default => 'employee.session.failed', // failed, stopped
        };
    }
}
