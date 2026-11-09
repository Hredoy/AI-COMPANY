<?php

namespace App\Http\Controllers;

use App\Models\Conversation;
use App\Models\ConversationMessage;
use App\Models\Employee;
use App\Services\Chat\ChatService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class ChatController extends Controller
{
    public function __construct(private ChatService $chat)
    {
    }

    private function err(string $code, string $msg, int $status): JsonResponse
    {
        return response()->json(['error' => ['code' => $code, 'message' => $msg]], $status);
    }

    private function summary(Conversation $c): array
    {
        $last = ConversationMessage::where('conversation_id', $c->id)->where('status', 'ok')->orderByDesc('seq')->first();

        return [
            'id' => $c->id, 'employee' => $c->employee->employee_id, 'employee_name' => $c->employee->name,
            'updated_at' => $c->updated_at, 'preview' => $last ? mb_substr($last->body, 0, 80) : null,
        ];
    }

    public function index(): JsonResponse
    {
        $rows = Conversation::with('employee:id,employee_id,name')->orderByDesc('updated_at')->limit(100)->get()->map(fn ($c) => $this->summary($c));

        return response()->json(['data' => $rows]);
    }

    public function forEmployee(Request $request, string $code): JsonResponse
    {
        $employee = Employee::where('employee_id', $code)->first();
        if (! $employee) {
            return $this->err('not_found', 'Employee not found.', 404);
        }
        try {
            [$c, $created] = $this->chat->conversationFor($employee, $request->user());
        } catch (\InvalidArgumentException $e) {
            return $this->err('validation_failed', $e->getMessage(), 422);
        }

        return response()->json(['data' => $this->summary($c->load('employee'))], $created ? 201 : 200);
    }

    public function messages(Conversation $conversation): JsonResponse
    {
        return response()->json(['data' => $conversation->messages()->get()->map->toApi()]);
    }

    public function post(Request $request, Conversation $conversation): JsonResponse
    {
        $d = $request->validate(['body' => ['required', 'string', 'min:1', 'max:8000']]);
        try {
            [$mine, $theirs] = $this->chat->post($conversation, $request->user(), $d['body']);
        } catch (\InvalidArgumentException $e) {
            return $this->err('validation_failed', $e->getMessage(), 422);
        }

        return response()->json(['data' => [$mine->toApi(), $theirs->toApi()]], 201);
    }
}
