<?php

namespace App\Services;

use App\Models\Agent;
use App\Models\Message;
use App\Models\Run;
use App\Models\Task;

class Jarvis
{
    private const PRIORITIES = ['low', 'normal', 'high'];

    public static function schema(): array
    {
        $text = ['type' => 'string'];
        $optional = ['type' => ['string', 'null']];
        $properties = [
            'display_text' => $text, 'speech_text' => $text, 'title' => $text, 'goal' => $text, 'success_test' => $text,
            'priority' => ['type' => 'string', 'enum' => self::PRIORITIES],
            'deadline' => $optional, 'category' => $text, 'question' => $optional,
        ];

        return ['type' => 'object', 'properties' => $properties, 'required' => array_keys($properties), 'additionalProperties' => false];
    }

    public static function prompt(): string
    {
        $instructions = Agent::where('key', 'jarvis')->value('instructions');
        $history = Message::latest('id')->limit(10)->get()->reverse()
            ->map(fn (Message $m) => ($m->role === 'user' ? 'Emon' : 'JARVIS').': '.$m->text)->implode("\n");
        $spoken = Message::where('role', 'user')->latest('id')->value('source') === 'voice'
            ? "Emon spoke the last message. Speech recognition may have misheard words.\n        " : '';
        $today = now(config('app.local_timezone'))->toDateString();

        return <<<PROMPT
        $instructions
        Today is $today.

        {$spoken}Handle Emon's last message. Fill every field:
        - display_text: your answer, in the language Emon used. Do the work in it when it can be done as text.
        - speech_text: the same answer as it should be read aloud: short, plain sentences, no markdown, code or links.
          For Bangla or Banglish, write it in Bangla script.
        - title, goal, success_test, priority, category: describe the task.
        - deadline: only if Emon gave one, else null.
        - question: if you are not sure what Emon wants, ask one question here, else null.
        You cannot run commands, send, publish, buy or change anything. Never say that you did.

        Conversation:
        $history
        PROMPT;
    }

    /** Stores JARVIS's answer on the task. The model's output is data: only known fields are read. */
    public static function record(Run $run): void
    {
        $task = Task::findOrFail($run->task_id);
        if ($run->status !== 'done') {
            $task->update(['status' => $run->status]);

            return;
        }

        $source = Message::where('task_id', $task->id)->where('role', 'user')->latest('id')->value('source') ?? 'typed';

        if ($run->kind === 'work') {
            $task->update(['status' => 'done', 'result' => $run->output]);
            Message::create(['workspace_id' => $task->workspace_id, 'task_id' => $task->id, 'role' => 'jarvis', 'text' => (string) $run->output]);

            return;
        }

        $data = json_decode((string) $run->output, true);
        if (! is_array($data) || ! is_string($data['display_text'] ?? null)) {
            $run->update(['status' => 'failed', 'error' => 'The model did not return the expected JSON.']);
            $task->update(['status' => 'failed']);

            return;
        }

        $field = fn (string $key, int $max = 2000) => is_string($data[$key] ?? null) && $data[$key] !== ''
            ? mb_substr($data[$key], 0, $max) : null;
        $question = $field('question');

        $task->update([
            'title' => $field('title', 200) ?? $task->title,
            'goal' => $field('goal'),
            'success_test' => $field('success_test'),
            'priority' => in_array($data['priority'] ?? null, self::PRIORITIES, true) ? $data['priority'] : 'normal',
            'deadline' => $field('deadline', 40),
            'category' => $field('category', 100),
            'status' => $question ? 'needs_info' : 'done',
            'result' => $data['display_text'],
        ]);
        Message::create([
            'workspace_id' => $task->workspace_id, 'task_id' => $task->id, 'role' => 'jarvis',
            'source' => $source,
            'text' => trim($data['display_text']."\n\n".($question ?? '')),
            'speech_text' => trim(($field('speech_text') ?? $data['display_text']).' '.($question ?? '')),
        ]);
    }
}
