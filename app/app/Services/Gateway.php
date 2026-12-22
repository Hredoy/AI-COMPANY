<?php

namespace App\Services;

use App\Models\Action;
use App\Models\Task;
use App\Models\WorkDocument;
use App\Models\Workspace;
use Illuminate\Support\Facades\DB;
use Throwable;

/**
 * The only place a model's proposal can turn into an effect. Anything not in CATALOG is refused.
 * L1 runs by itself. L4 runs only from approve(), which needs a click on the exact arguments.
 */
class Gateway
{
    public const CATALOG = [
        'save_document' => ['level' => 1, 'arguments' => ['name' => 200, 'content' => 20000]],
        'run_code' => ['level' => 1, 'arguments' => ['language' => 10, 'code' => 20000]],
        'delete_document' => ['level' => 4, 'arguments' => ['name' => 200]],
        // Only queues it: every step on the PC still needs a key press there.
        'computer_task' => ['level' => 1, 'arguments' => ['content' => 600], 'chat_only' => true],
    ];

    private const MAX_PER_ANSWER = 5;

    /** For the model's output schema. Strict schemas need every field, so unused ones are null. */
    public static function schema(): array
    {
        $optional = ['type' => ['string', 'null']];
        $properties = [
            'type' => ['type' => 'string', 'enum' => array_keys(self::CATALOG)],
            'name' => $optional, 'content' => $optional, 'language' => $optional, 'code' => $optional,
            'reason' => ['type' => 'string'],
        ];

        return ['type' => 'array', 'items' => [
            'type' => 'object', 'properties' => $properties, 'required' => array_keys($properties), 'additionalProperties' => false,
        ]];
    }

    public const PROMPT = <<<'TEXT'
    - actions: what you propose to do, usually empty. The application checks and performs it, not you:
      save_document(name, content) keeps a work document. run_code(language php|python|node, code) runs
      code in a sandbox with no network. delete_document(name) waits for Emon's approval.
      computer_task(content) asks the Windows helper to do something on Emon's PC, only when Emon asks for that. Put null in
      the fields an action does not use. Never claim an action is done; say you proposed it.
    TEXT;

    /** PostgreSQL text takes no NUL byte or broken UTF-8, and code output can hold both. */
    public static function clean(mixed $text, int $max = 20000): string
    {
        return mb_substr(mb_scrub(str_replace("\0", '', is_string($text) ? $text : '')), 0, $max);
    }

    /** Records proposals. Nothing is performed here: see runQueued() and approve(). */
    public static function propose(mixed $proposals, Task $task, bool $fromChat = false): void
    {
        if (! is_array($proposals)) {
            return;
        }
        foreach (array_slice($proposals, 0, self::MAX_PER_ANSWER) as $proposal) {
            $type = is_array($proposal) && is_string($proposal['type'] ?? null) ? $proposal['type'] : '';
            $rule = self::CATALOG[$type] ?? null;
            $arguments = [];
            $valid = $rule && ($fromChat || empty($rule['chat_only']));
            foreach ($rule['arguments'] ?? [] as $key => $max) {
                $value = $proposal[$key] ?? null;
                $valid = $valid && is_string($value) && $value !== '' && mb_strlen($value) <= $max;
                $arguments[$key] = is_string($value) ? self::clean($value, $max) : $value;
            }
            if ($valid && $type === 'run_code') {
                $valid = in_array($arguments['language'], Sandbox::LANGUAGES, true);
            }
            $json = json_encode($arguments, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
            $level = $rule['level'] ?? 4;

            $action = Action::create([
                'workspace_id' => $task->workspace_id, 'task_id' => $task->id,
                'type' => self::clean($type, 50) ?: 'unknown', 'level' => $level,
                'arguments' => $json, 'hash' => self::hash($type, $json),
                'reason' => self::clean(is_array($proposal) ? ($proposal['reason'] ?? '') : '', 500) ?: null,
                'status' => ! $valid ? 'refused' : ($level >= 4 ? 'waiting' : 'queued'),
                'expires_at' => $valid && $level >= 4 ? now()->addDay() : null,
            ]);
            Audit::log('action.'.$action->status, ['action' => $action->id, 'type' => $action->type]);
        }
    }

    /** Performs the L0/L1 actions that were just proposed. Call outside any transaction: code can take a while. */
    public static function runQueued(int $taskId): void
    {
        foreach (Action::where('task_id', $taskId)->where('status', 'queued')->orderBy('id')->get() as $action) {
            // The level is read from the catalog again, never trusted from the row.
            if ((self::CATALOG[$action->type]['level'] ?? 4) >= 4) {
                continue;
            }
            if (self::killed($action)) {
                $action->update(['status' => 'refused', 'result' => 'The kill switch was on.']);

                continue;
            }
            if (Action::whereKey($action->id)->where('status', 'queued')->update(['status' => 'running'])) {
                self::perform($action);
            }
        }
    }

    /** Emon's click. $hash is of the arguments that were on screen. */
    public static function approve(int $id, string $hash): Action
    {
        $action = DB::transaction(function () use ($id, $hash) {
            // Locked, so two clicks cannot both get through.
            $action = Action::lockForUpdate()->findOrFail($id);
            abort_if(self::killed($action), 423, 'The kill switch is on.');
            abort_unless($action->status === 'waiting', 409, 'This action is not waiting for approval.');
            abort_if(now()->greaterThan($action->expires_at), 409, 'This approval request has expired.');
            abort_unless(
                hash_equals($action->hash, $hash) && hash_equals($action->hash, self::hash($action->type, $action->arguments)),
                409, 'The action changed since it was shown. Review it again.'
            );
            $action->update(['status' => 'running', 'decided_at' => now()]);
            Audit::log('action.approved', ['action' => $action->id, 'hash' => $hash]);

            return $action;
        });
        self::perform($action);

        return $action->fresh();
    }

    public static function reject(int $id): void
    {
        abort_unless(Action::whereKey($id)->where('status', 'waiting')->update(['status' => 'rejected', 'decided_at' => now()]), 409);
        Audit::log('action.rejected', ['action' => $id]);
    }

    private static function hash(string $type, string $arguments): string
    {
        return hash('sha256', $type."\n".$arguments);
    }

    private static function killed(Action $action): bool
    {
        return (bool) Workspace::whereKey($action->workspace_id)->value('killed');
    }

    private static function perform(Action $action): void
    {
        $a = json_decode($action->arguments, true);
        try {
            [$ok, $result] = match ($action->type) {
                'save_document' => [true, self::save($action, $a['name'], $a['content'])],
                'run_code' => app(Sandbox::class)->run($a['language'], $a['code']),
                'delete_document' => [true, WorkDocument::where('name', $a['name'])->delete().' version(s) deleted'],
                'computer_task' => [true, 'Waiting for the helper, task #'.Computer::create($a['content'])->id],
            };
        } catch (Throwable $e) {
            report($e);
            [$ok, $result] = [false, 'The action failed.'];
        }
        $action->update(['status' => $ok ? 'done' : 'failed', 'result' => self::clean((string) $result)]);
        Audit::log('action.'.($ok ? 'done' : 'failed'), ['action' => $action->id]);
    }

    /** A new version each time: saving never destroys earlier text. */
    private static function save(Action $action, string $name, string $content): string
    {
        WorkDocument::create(['workspace_id' => $action->workspace_id, 'task_id' => $action->task_id, 'name' => $name, 'content' => $content]);

        return "Saved \"$name\".";
    }
}
