<?php

namespace App\Http\Controllers;

use App\Models\Message;
use App\Models\Run;
use App\Models\RunEvent;
use App\Models\RunProfile;
use App\Models\Task;
use App\Models\Workspace;
use App\Services\Audit;
use App\Services\Context;
use App\Services\Jarvis;
use App\Services\Memories;
use App\Services\RunQueue;
use App\Services\Speech;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

class CompanyController extends Controller
{
    public function state(Request $request)
    {
        return [
            'workspace' => $this->workspace($request)->only('name', 'killed', 'paused_reason'),
            'usage' => ['codex_today' => RunQueue::codexToday(), 'cap' => RunQueue::DAILY_CODEX_CAP],
            'profiles' => RunProfile::orderBy('id')->get(['id', 'name', 'provider', 'is_default']),
            'voice' => Speech::configured(),
            'pending_memories' => Memories::pending()->count(),
            'messages' => Message::latest('id')->limit(50)->get(['id', 'role', 'source', 'text', 'speech_text', 'task_id'])->reverse()->values(),
            'tasks' => Task::latest('id')->limit(50)->get(),
            'runs' => Run::latest('id')->limit(30)->get([
                'id', 'task_id', 'profile', 'provider', 'status', 'error', 'tokens_in', 'tokens_out', 'started_at', 'finished_at',
            ]),
        ];
    }

    public function chat(Request $request)
    {
        $this->ensureNotKilled($request);
        $data = $request->validate(['text' => ['required', 'string', 'max:8000'], 'profile_id' => ['nullable', 'integer'],
            // Claiming "voice" only ever takes rights away: voice cannot approve.
            'source' => ['nullable', 'in:typed,voice']]);
        $profile = isset($data['profile_id'])
            ? RunProfile::findOrFail($data['profile_id'])
            : RunProfile::where('is_default', true)->firstOrFail();
        abort_if($profile->provider !== 'codex', 422, 'Chat runs on a Codex profile. Start Claude from a task.');

        return response()->json($this->submit($profile, $data['text'], $data['source'] ?? 'typed'), 201);
    }

    /** Push-to-talk: the recording is turned into text, then handled like a message. */
    public function voice(Request $request)
    {
        $this->ensureNotKilled($request);
        $data = $request->validate([
            'audio' => ['required', 'file', 'max:2048'],
            'language' => ['required', Rule::in(Speech::LANGUAGES)],
        ]);
        $wav = $request->file('audio')->get();
        abort_unless(str_starts_with($wav, 'RIFF'), 422, 'Expected a WAV recording.');
        $profile = RunProfile::where('is_default', true)->firstOrFail();
        $text = Speech::transcribe($wav, $data['language']);
        $this->submit($profile, $text, 'voice');

        return response()->json(['transcript' => $text], 201);
    }

    /** Only replies to spoken commands are read aloud. */
    public function speech(Request $request, int $message)
    {
        $this->ensureNotKilled($request);
        $message = Message::where('role', 'jarvis')->where('source', 'voice')->findOrFail($message);

        return response(Speech::synthesize($message->speech_text ?: $message->text), 200, ['Content-Type' => 'audio/mpeg']);
    }

    private function submit(RunProfile $profile, string $text, string $source): Task
    {
        return DB::transaction(function () use ($profile, $text, $source) {
            $task = Task::latest('id')->where('status', 'needs_info')->first() ?? Task::create([
                'workspace_id' => $profile->workspace_id,
                'title' => mb_strimwidth($text, 0, 80, '…'),
                'request' => $text,
            ]);
            Message::create(['workspace_id' => $task->workspace_id, 'task_id' => $task->id, 'role' => 'user', 'source' => $source, 'text' => $text]);
            RunQueue::add($task, $profile, 'intake', Jarvis::prompt($task));

            return $task->fresh();
        });
    }

    /** One run per click. Claude is only accepted when nothing else is queued or running, so it starts now. */
    public function run(Request $request, int $task)
    {
        $this->ensureNotKilled($request);
        $data = $request->validate(['profile_id' => ['required', 'integer']]);
        $task = Task::findOrFail($task);
        $profile = RunProfile::findOrFail($data['profile_id']);

        return DB::transaction(function () use ($task, $profile) {
            DB::select('select pg_advisory_xact_lock(1)');
            $active = Run::whereIn('status', ['queued', 'running']);
            abort_if((clone $active)->where('task_id', $task->id)->exists(), 409, 'This task already has a run.');
            abort_if($profile->provider === 'claude' && $active->exists(), 409, 'The runner is busy. Try again when it is free.');

            $prompt = "Do this task and answer with the finished result as text.\n\nTask: {$task->request}\n"
                ."Goal: {$task->goal}\nSuccess test: {$task->success_test}\n\n".Context::memory($task->request);

            return response()->json(RunQueue::add($task, $profile, 'work', $prompt)->only('id', 'status'), 201);
        });
    }

    public function events(Request $request, int $run)
    {
        Run::findOrFail($run);

        return RunEvent::where('run_id', $run)->where('id', '>', $request->integer('after'))
            ->orderBy('id')->limit(500)->get(['id', 'line']);
    }

    public function stop(int $run)
    {
        $run = Run::findOrFail($run);
        if ($run->status === 'queued') {
            $run->update(['status' => 'stopped', 'finished_at' => now()]);
            Task::whereKey($run->task_id)->update(['status' => 'stopped']);
        } elseif ($run->status === 'running') {
            $run->update(['stop_requested' => true]);
        }
        Audit::log('run.stop', ['run' => $run->id]);

        return ['ok' => true];
    }

    public function kill(Request $request)
    {
        $on = $request->validate(['on' => ['required', 'boolean']])['on'];
        $this->workspace($request)->update(['killed' => $on]);
        Audit::log('kill_switch', ['on' => (bool) $on]);

        return ['killed' => (bool) $on];
    }

    public function resume(Request $request)
    {
        $this->workspace($request)->update(['paused_reason' => null]);
        Audit::log('queue.resumed');

        return ['ok' => true];
    }

    public function makeDefault(int $profile)
    {
        $profile = RunProfile::findOrFail($profile);
        abort_if($profile->provider !== 'codex', 422, 'Only a Codex profile can be the background default.');
        RunProfile::query()->update(['is_default' => false]);
        $profile->update(['is_default' => true]);
        Audit::log('profile.default', ['profile' => $profile->name]);

        return ['ok' => true];
    }

    private function workspace(Request $request): Workspace
    {
        return Workspace::findOrFail($request->user()->workspace_id);
    }

    private function ensureNotKilled(Request $request): void
    {
        abort_if($this->workspace($request)->killed, 423, 'The kill switch is on.');
    }
}
