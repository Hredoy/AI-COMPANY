<?php

namespace App\Services\Memory;

use App\Models\AgentSession;
use App\Models\Employee;
use App\Models\ExecutionLog;
use App\Models\Task;

/**
 * Turns a finished or failed session into memory notes. Deterministic (no model call) and best-effort: nothing
 * thrown here may reach the task flow.
 */
class OutcomeWriter
{
    public function __construct(private readonly MemoryService $memory)
    {
    }

    public function finished(Task $t, AgentSession $s): void
    {
        try {
            $this->memory->capture($this->spec($t, $s, 'finished', "Finished: {$t->title}", "Result: ready for review\n"));
            $this->lessons($t, $s);
        } catch (\Throwable $e) {
            report($e);
        }
    }

    public function failed(Task $t, AgentSession $s, string $why): void
    {
        try {
            $tail = ExecutionLog::where('session_id', $s->id)->orderByDesc('seq')->limit(5)->pluck('message')->reverse()->values()->all();
            $body = "Result: failed\nReason: {$why}\n";
            if ($tail !== []) {
                $body .= "\nLast log lines:\n".implode("\n", array_map(fn ($l) => '- '.mb_substr(trim((string) $l), 0, 300), $tail))."\n";
            }
            $this->memory->capture($this->spec($t, $s, 'failed', "Failed: {$t->title}", $body));
            $this->lessons($t, $s);
        } catch (\Throwable $e) {
            report($e);
        }
    }

    private function lessons(Task $t, AgentSession $s): void
    {
        $by = $this->code($s);
        $i = 0;
        $seen = [];
        foreach (ExecutionLog::where('session_id', $s->id)->orderBy('seq')->pluck('message') as $msg) {
            foreach (LessonParser::fromText((string) $msg) as $l) {
                $key = md5($l['title']."\n".$l['body']);
                if (isset($seen[$key]) || count($seen) >= LessonParser::MAX) {
                    continue;
                }
                $seen[$key] = true;
                $this->memory->capture([
                    'kind' => 'lesson', 'title' => $l['title'], 'body' => $l['body'], 'scope' => $l['scope'],
                    'project_id' => $t->project_id, 'created_by' => $by, 'confidence' => 0.5,
                    'source_refs' => ["task:{$t->id}", "session:{$s->id}"],
                    'dedupe_key' => "lesson:{$s->id}:".$i++,
                ]);
            }
        }
    }

    private function code(AgentSession $s): string
    {
        return (string) Employee::whereKey($s->employee_id)->value('employee_id');
    }

    private function spec(Task $t, AgentSession $s, string $kind, string $title, string $result): array
    {
        $dur = $s->started_at && $s->ended_at ? max(0, $s->ended_at->diffInSeconds($s->started_at, true)) : null;
        $body = "Task: {$t->title}\nClass: {$t->task_class}\nAssignee: {$this->code($s)}\nBranch: {$s->branch}\n"
            .'Duration: '.($dur === null ? 'unknown' : (int) $dur.'s')."\n"
            .'Cost: $'.number_format(((int) $s->cost_cents) / 100, 2)."\n\n".$result;

        return [
            'kind' => 'outcome', 'title' => $title, 'body' => $body, 'scope' => 'project', 'project_id' => $t->project_id,
            'created_by' => $this->code($s), 'confidence' => 0.5,
            'source_refs' => ["task:{$t->id}", "session:{$s->id}"], 'dedupe_key' => "outcome:{$s->id}:{$kind}",
        ];
    }
}
