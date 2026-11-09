<?php

namespace App\Services\Chat;

use App\Models\Conversation;
use App\Models\ConversationMessage;
use App\Models\Employee;
use App\Models\EmployeePrompt;
use App\Models\User;
use Illuminate\Support\Facades\DB;

class ChatService
{
    private const HISTORY = 30;

    public function __construct(private EmployeeResponder $responder)
    {
    }

    /** @return array{0: Conversation, 1: bool} the conversation and whether it was just created */
    public function conversationFor(Employee $employee, User $by): array
    {
        if ($employee->status !== 'active') {
            throw new \InvalidArgumentException('That employee is not active.');
        }
        $c = Conversation::firstOrCreate(['kind' => 'direct', 'employee_id' => $employee->id], ['created_by' => $by->id]);

        return [$c, $c->wasRecentlyCreated];
    }

    /** The employee's approved system prompt, with a plain fallback so a missing prompt never breaks chat. */
    public static function systemFor(Employee $employee): string
    {
        $prompt = EmployeePrompt::where('employee_id', $employee->id)->where('status', 'approved')->orderByDesc('version')->value('prompt');

        return trim(($prompt ?: "You are {$employee->name}, {$employee->role}.")."\n\nStay in character as this employee. Be concise and honest; say when you do not know.");
    }

    /**
     * Stores the CEO's message, asks the employee, stores the answer (or the failure). Never throws for a bad reply.
     *
     * @return array{0: ConversationMessage, 1: ConversationMessage}
     *
     * @throws \InvalidArgumentException employee no longer active
     */
    public function post(Conversation $c, User $by, string $body): array
    {
        $employee = Employee::findOrFail($c->employee_id);
        if ($employee->status !== 'active') {
            throw new \InvalidArgumentException('That employee is not active.');
        }
        $mine = $this->append($c, 'ceo', $by->id, $body, 'human');

        $history = ConversationMessage::where('conversation_id', $c->id)->where('status', 'ok')->where('body', '<>', '')
            ->orderByDesc('seq')->limit(self::HISTORY)->get()->reverse()->values()
            ->map(fn (ConversationMessage $m) => ['role' => $m->author_type === 'employee' ? 'assistant' : 'user', 'content' => $m->body])->all();

        try {
            $reply = $this->responder->reply($employee, self::systemFor($employee), $history, 'chat');
        } catch (\Throwable $e) {
            report($e);
            $reply = Reply::failed('The reply could not be produced.');
        }

        $theirs = $this->append($c, 'employee', $employee->employee_id, $reply->text, $reply->source, $reply->ok() ? 'ok' : 'failed', $reply->error, $reply->cents);

        return [$mine, $theirs];
    }

    private function append(Conversation $c, string $type, ?string $authorId, string $body, string $source, string $status = 'ok', ?string $error = null, int $cents = 0): ConversationMessage
    {
        return DB::transaction(function () use ($c, $type, $authorId, $body, $source, $status, $error, $cents) {
            Conversation::whereKey($c->id)->lockForUpdate()->firstOrFail(); // serialises seq assignment
            $seq = (int) ConversationMessage::where('conversation_id', $c->id)->max('seq') + 1;
            $m = ConversationMessage::create([
                'conversation_id' => $c->id, 'seq' => $seq, 'author_type' => $type, 'author_id' => $authorId, 'body' => $body,
                'source' => $source, 'status' => $status, 'error' => $error, 'cost_cents' => $cents,
            ]);
            $c->touch();

            return $m;
        });
    }
}
