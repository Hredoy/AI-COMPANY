<?php

namespace App\Services;

class TaskStateMachine
{
    public const STATUSES = ['created', 'planned', 'assigned', 'running', 'blocked', 'in_review', 'qa', 'security_review', 'awaiting_approval', 'done', 'cancelled'];

    public const TERMINAL = ['done', 'cancelled'];

    private const MAP = [
        'created' => ['planned'],
        'planned' => ['assigned'],
        'assigned' => ['running', 'planned'],
        'running' => ['blocked', 'in_review', 'assigned'],
        'blocked' => ['running', 'assigned'],
        'in_review' => ['qa', 'running'],
        'qa' => ['security_review', 'running'],
        'security_review' => ['awaiting_approval', 'running'],
        'awaiting_approval' => ['done', 'running'],
        'done' => [],
        'cancelled' => [],
    ];

    /** Moves an agent (a running session) may make. Nothing past in_review, nothing cancels. */
    private const AGENT = [['assigned', 'running'], ['running', 'blocked'], ['blocked', 'running'], ['running', 'in_review'], ['running', 'assigned'], ['blocked', 'assigned']];

    /** Pure graph check, ignoring who moves. */
    public static function can(string $from, string $to): bool
    {
        if ($to === 'cancelled') {
            return ! in_array($from, self::TERMINAL, true) && isset(self::MAP[$from]);
        }

        return in_array($to, self::MAP[$from] ?? [], true);
    }

    /** Graph check plus actor rules: only the CEO marks done; agents cannot move past in_review; the system only cancels early tasks. */
    public static function allows(string $from, string $to, TaskActor $actor): bool
    {
        if (! self::can($from, $to)) {
            return false;
        }

        return match ($actor->type) {
            'ceo' => true,
            'staff' => $to !== 'done',
            'agent' => in_array([$from, $to], self::AGENT, true),
            'system' => $to === 'cancelled' && in_array($from, ['created', 'planned', 'assigned'], true),
            default => false,
        };
    }
}
