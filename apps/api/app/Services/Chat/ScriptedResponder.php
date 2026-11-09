<?php

namespace App\Services\Chat;

use App\Models\Employee;

/** Deterministic stand-in for tests and demo mode. Every reply says it is simulated and is stored as source=simulated. */
class ScriptedResponder implements EmployeeResponder
{
    public function reply(Employee $employee, string $system, array $messages, string $kind, array $ctx = []): Reply
    {
        $who = "{$employee->name} ({$employee->role})";
        $last = trim((string) (end($messages)['content'] ?? ''));
        $snippet = mb_strlen($last) > 80 ? mb_substr($last, 0, 80).'…' : $last;

        $text = match ($kind) {
            'meeting' => "[Simulated] {$who} on \"".($ctx['goal'] ?? 'the topic').'" (round '.($ctx['round'] ?? 1).'): I would break this into small steps, start with the riskiest one, and report blockers early.',
            'report' => json_encode($this->report($ctx), JSON_THROW_ON_ERROR),
            'review' => json_encode($this->review($ctx), JSON_THROW_ON_ERROR),
            default => "[Simulated reply from {$who}] I received: \"{$snippet}\". This is a scripted demo answer, not model output.",
        };

        return new Reply($text, 'simulated', 0);
    }

    /** @return array{findings: list<array{severity: string, title: string, detail: string}>} */
    private function review(array $ctx): array
    {
        $stage = (string) ($ctx['stage'] ?? 'qa');

        return ['findings' => [
            ['severity' => 'medium', 'title' => "[Simulated] {$stage} review: add coverage for edge cases", 'detail' => '[Simulated] Scripted demo finding, not model output.'],
            ['severity' => 'info', 'title' => "[Simulated] {$stage} review: document the behaviour", 'detail' => '[Simulated] Scripted demo finding, not model output.'],
        ]];
    }

    /** @return array{summary: string, decisions: list<string>, action_items: list<array{title: string, task_class: string}>} */
    private function report(array $ctx): array
    {
        $goal = (string) ($ctx['goal'] ?? 'the meeting goal');

        return [
            'summary' => "[Simulated] The team discussed \"{$goal}\" and agreed on a first step.",
            'decisions' => ["[Simulated] Proceed with \"{$goal}\" in small increments."],
            'action_items' => [
                ['title' => "[Simulated] First step for: {$goal}", 'task_class' => 'coding'],
                ['title' => "[Simulated] Verify: {$goal}", 'task_class' => 'qa'],
            ],
        ];
    }
}
