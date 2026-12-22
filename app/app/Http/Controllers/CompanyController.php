<?php

namespace App\Http\Controllers;

use App\Models\Action;
use App\Models\Message;
use App\Models\Run;
use App\Models\RunEvent;
use App\Models\RunProfile;
use App\Models\Specialist;
use App\Models\Task;
use App\Models\WorkDocument;
use App\Models\Workspace;
use App\Services\Audit;
use App\Services\Computer;
use App\Services\Context;
use App\Services\Gateway;
use App\Services\Growth;
use App\Services\Jarvis;
use App\Services\Memories;
use App\Services\RunQueue;
use App\Services\Speech;
use App\Services\Skills;
use App\Services\Team;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

class CompanyController extends Controller
{
    public function queueHealth(Request $request)
    {
        return RunQueue::health($this->workspace($request));
    }

    public function state(Request $request)
    {
        $specialists = Specialist::orderBy('name')->get();
        $names = $specialists->pluck('name', 'id');
        $messages = Message::latest('id')->limit(50)->get(['id', 'role', 'source', 'text', 'speech_text', 'task_id', 'specialist_id'])
            ->reverse()->values()->map(function (Message $message) use ($names) {
                $message->speaker = $names->get($message->specialist_id);

                return $message;
            });
        $delegations = Run::where('kind', 'specialist')->latest('id')->limit(30)->get(['id', 'task_id', 'status', 'meta', 'created_at'])
            ->map(function (Run $run) use ($names) {
                $meta = json_decode((string) $run->meta, true) ?: [];

                return ['id' => $run->id, 'task_id' => $run->task_id, 'status' => $run->status,
                    'specialist_id' => $meta['specialist_id'] ?? null, 'name' => $names->get($meta['specialist_id'] ?? 0),
                    'reason' => $meta['reason'] ?? '', 'created_at' => $run->created_at];
            });
        return [
            'workspace' => $this->workspace($request)->only('name', 'killed', 'paused_reason'),
            'usage' => ['codex_today' => RunQueue::codexToday(), 'cap' => RunQueue::dailyCap()],
            'profiles' => RunProfile::orderBy('id')->get(['id', 'name', 'provider', 'is_default']),
            'voice' => Speech::configured(),
            'piper_voice' => Speech::piperConfigured(),
            'azure_voice' => Speech::azureConfigured(),
            'helper_online' => Computer::online(),
            'pending_memories' => Memories::pending()->count(),
            // Everything waiting for a click, then the latest of the rest.
            'actions' => Action::orderByRaw("status = 'waiting' desc")->orderByDesc('id')->limit(30)
                ->get(['id', 'task_id', 'type', 'level', 'arguments', 'hash', 'reason', 'status', 'result', 'expires_at']),
            'documents' => WorkDocument::latest('id')->limit(20)->get(['id', 'name', 'content']),
            'messages' => $messages,
            'specialists' => $specialists->map(fn (Specialist $s) => [
                'id' => $s->id, 'key' => $s->key, 'name' => $s->name, 'purpose' => $s->purpose, 'instructions' => $s->instructions,
                'created_by' => $s->created_by, 'skills' => Skills::keysFor($s->name, $s->purpose),
                'usable' => $s->usable(), 'hash' => $s->hash(),
            ]),
            'delegations' => $delegations,
            'tasks' => Task::latest('id')->limit(50)->get(),
            'runs' => Run::latest('id')->limit(30)->get([
                'id', 'task_id', 'profile', 'provider', 'status', 'error', 'tokens_in', 'tokens_out', 'started_at', 'finished_at',
            ]),
        ];
    }

    public function approveSpecialist(Request $request, int $specialist)
    {
        $hash = $request->validate(['hash' => ['required', 'string', 'size:64']])['hash'];
        $specialist = Specialist::findOrFail($specialist);
        abort_if($specialist->usable(), 409, 'This specialist is already approved.');
        abort_unless(hash_equals($specialist->hash(), $hash), 409, 'The text changed. Review it again.');
        $specialist->update(['approved_at' => now()]);
        Audit::log('specialist.approved', ['specialist' => $specialist->id]);

        return ['ok' => true];
    }

    /** Only a proposal can be discarded here. */
    public function discardSpecialist(int $specialist)
    {
        $specialist = Specialist::findOrFail($specialist);
        abort_if($specialist->usable(), 409, 'This specialist is already approved.');
        $specialist->delete();
        Audit::log('specialist.discarded', ['specialist' => $specialist->id]);

        return ['ok' => true];
    }

    public function computer()
    {
        return Task::where('team', 'computer')->latest('id')->limit(10)->get()->map(fn (Task $t) => [
            'id' => $t->id, 'goal' => $t->request, 'status' => $t->status, 'result' => $t->result,
            'steps' => Computer::steps($t)->map(function (Run $r) {
                $meta = json_decode((string) $r->meta, true) ?: [];

                return ['id' => $r->id, 'status' => $r->status, 'proposal' => $r->output, 'outcome' => $meta['outcome'] ?? null, 'note' => $meta['note'] ?? null];
            })->values(),
        ]);
    }

    public function computerStore(Request $request)
    {
        $this->ensureNotKilled($request);

        return response()->json(Computer::create($request->validate(['goal' => ['required', 'string', 'max:'.Computer::MAX_GOAL]])['goal'])->only('id'), 201);
    }

    public function computerStop(int $task)
    {
        $task = Task::where('team', 'computer')->findOrFail($task);
        $task->update(['status' => 'stopped']);
        Run::where('task_id', $task->id)->where('status', 'queued')->update(['status' => 'stopped', 'finished_at' => now()]);
        Run::where('task_id', $task->id)->where('status', 'running')->update(['stop_requested' => true]);
        Audit::log('computer.stopped', ['task' => $task->id]);

        return ['ok' => true];
    }

    public function chat(Request $request)
    {
        $this->ensureNotKilled($request);
        $data = $request->validate(['text' => ['required', 'string', 'max:8000'], 'profile_id' => ['nullable', 'integer'],
            // Claiming "voice" only ever takes rights away: voice cannot approve.
            'source' => ['nullable', 'in:typed,voice'],
            'speech_language' => ['nullable', 'in:bn-BD,en-US']]);
        $profile = isset($data['profile_id'])
            ? RunProfile::findOrFail($data['profile_id'])
            : RunProfile::where('is_default', true)->firstOrFail();
        abort_if($profile->provider !== 'codex', 422, 'Chat runs on a Codex profile. Start Claude from a task.');

        return response()->json($this->submit($profile, $data['text'], $data['source'] ?? 'typed', $data['speech_language'] ?? null), 201);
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
        $this->submit($profile, $text, 'voice', $data['language'] === 'en-US' ? 'en-US' : 'bn-BD');

        return response()->json(['transcript' => $text], 201);
    }

    public function testSpeech(Request $request)
    {
        $this->ensureNotKilled($request);
        $language = $request->validate(['language' => ['required', Rule::in(['bn-BD', 'en-US'])]])['language'];
        $text = $language === 'bn-BD' ? 'আমি পায়েল। আমি প্রস্তুত।' : 'I am Payel. I am ready.';

        return response(Speech::synthesize($text), 200, ['Content-Type' => Speech::mimeType($text)]);
    }
    public function speech(Request $request, int $message)
    {
        $this->ensureNotKilled($request);
        $message = Message::where('role', 'jarvis')->findOrFail($message);

        $text = $message->speech_text ?: $message->text;
        if (! preg_match('/\\p{Bengali}/u', $text) && preg_match('/\\p{Bengali}/u', $message->text)) {
            $text = $message->text;
        }

        return response(Speech::synthesize($text), 200, ['Content-Type' => Speech::mimeType($text)]);
    }

    private function submit(RunProfile $profile, string $text, string $source, ?string $speechLanguage = null): Task
    {
        return DB::transaction(function () use ($profile, $text, $source, $speechLanguage) {
            $task = Task::latest('id')->whereNull('team')->where('status', 'needs_info')->first() ?? Task::create([
                'workspace_id' => $profile->workspace_id,
                'title' => mb_strimwidth($text, 0, 80, '…'),
                'request' => $text,
            ]);
            Message::create(['workspace_id' => $task->workspace_id, 'task_id' => $task->id, 'role' => 'user', 'source' => $source, 'text' => $text]);
            RunQueue::add($task, $profile, 'intake', Jarvis::prompt($task, $speechLanguage));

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
            abort_if($task->team === 'computer' || $task->parent_id !== null || ($task->team && in_array($task->status, ['queued', 'running'], true)), 409, 'A team is working on this task.');
            abort_if($profile->provider === 'claude' && $active->exists(), 409, 'The runner is busy. Try again when it is free.');

            $prompt = Skills::prompt(null, $task->request)."\n\nDo this task and answer with the finished result as text.\n\nTask: {$task->request}\n"
                ."Goal: {$task->goal}\nSuccess test: {$task->success_test}\n\n".Context::memory($task->request);

            return response()->json(RunQueue::add($task, $profile, 'work', $prompt)->only('id', 'status'), 201);
        });
    }

    /** Sends a task to the CTO or COO team. Only a click starts one, because it uses several runs. */
    public function team(Request $request, int $task)
    {
        $this->ensureNotKilled($request);
        $lead = $request->validate(['lead' => ['required', Rule::in(Team::LEADS)]])['lead'];
        $task = Task::whereNull('parent_id')->findOrFail($task);

        return DB::transaction(function () use ($task, $lead) {
            DB::select('select pg_advisory_xact_lock(1)');
            abort_if($task->team !== null, 409, 'This task already has a team.');
            abort_if(Run::where('task_id', $task->id)->whereIn('status', ['queued', 'running'])->exists(), 409, 'This task already has a run.');
            $profile = RunProfile::where('is_default', true)->firstOrFail();

            return response()->json(Team::start($task, $lead, $profile)->only('id', 'status'), 201);
        });
    }

    public function approve(Request $request, int $action)
    {
        $hash = $request->validate(['hash' => ['required', 'string', 'size:64']])['hash'];

        return Gateway::approve($action, $hash)->only('id', 'status', 'result');
    }

    public function reject(int $action)
    {
        Gateway::reject($action);

        return ['ok' => true];
    }

    public function events(Request $request, int $run)
    {
        Run::findOrFail($run);

        return RunEvent::where('run_id', $run)->where('id', '>', $request->integer('after'))
            ->orderBy('id')->limit(500)->get(['id', 'line']);
    }

    public function showRun(int $run)
    {
        return Run::findOrFail($run)->only('id', 'task_id', 'profile', 'provider', 'status', 'error',
            'tokens_in', 'tokens_out', 'started_at', 'finished_at');
    }

    public function stop(int $run)
    {
        $run = Run::findOrFail($run);
        if ($run->status === 'queued') {
            $run->update(['status' => 'stopped', 'finished_at' => now()]);
            $task = Task::findOrFail($run->task_id);
            if ($task->team === 'growth') {
                Growth::record($run, $task);
            } elseif ($task->team) {
                Team::halt($task, $task->parent_id ? Task::findOrFail($task->parent_id) : $task, 'stopped');
            } else {
                $task->update(['status' => 'stopped']);
            }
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
