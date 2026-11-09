<?php

namespace App\Services;

use Illuminate\Support\Facades\Redis;
use Illuminate\Support\Str;

/**
 * Publishes office events (envelope v1) to the Redis stream read by the office-state service.
 * The stream key is written raw (no Laravel key prefix) so both sides see the same key.
 */
class EventPublisher
{
    /** Keep in sync with packages/events/src/types.ts (enforced by a test). */
    public const TYPES = [
        'employee.session.started',
        'employee.session.heartbeat',
        'employee.session.waiting',
        'employee.session.completed',
        'employee.session.failed',
        'employee.session.interrupted',
        'employee.session.recovered',
        'employee.task.blocked',
        'employee.task.unblocked',
        'employee.meeting.joined',
        'employee.meeting.left',
        'employee.meeting.turn',
    ];

    /** @return string the event id */
    public function publish(string $type, string $employeeCode, array $data, string $origin, ?string $id = null): string
    {
        if (! in_array($type, self::TYPES, true)) {
            throw new \InvalidArgumentException("Unknown event type: $type");
        }
        if (! preg_match('/^[A-Z]+-\d{3,}$/', $employeeCode)) {
            throw new \InvalidArgumentException("Invalid employee code: $employeeCode");
        }
        $id ??= (string) Str::uuid();
        $json = json_encode([
            'v' => 1, 'id' => $id, 'type' => $type, 'occurred_at' => now()->utc()->format('Y-m-d\TH:i:s.v\Z'),
            'origin' => $origin, 'employee_id' => $employeeCode, 'data' => (object) $data,
        ], JSON_THROW_ON_ERROR);

        Redis::connection()->client()->executeRaw([
            'XADD', config('office.stream'), 'MAXLEN', '~', (string) config('office.stream_maxlen'), '*', 'event', $json,
        ]);

        return $id;
    }
}
