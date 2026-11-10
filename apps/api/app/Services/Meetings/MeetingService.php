<?php

namespace App\Services\Meetings;

use App\Models\AgentSession;
use App\Models\Employee;
use App\Models\Meeting;
use App\Models\MeetingMessage;
use App\Models\MeetingParticipant;
use App\Models\MeetingReport;
use App\Models\Project;
use App\Models\User;
use App\Services\Audit;
use App\Services\BudgetService;
use App\Services\Chat\ChatService;
use App\Services\Chat\EmployeeResponder;
use App\Services\Chat\Reply;
use App\Services\EventPublisher;
use App\Services\Memory\MemoryPrompt;
use App\Services\ProjectAccess;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * Turn-based meetings. One `advance` call = one speaker's turn, so a meeting is resumable and visible turn by turn.
 * The office learns about it only through events (joined, turn, left); nothing here animates anything by itself.
 */
class MeetingService
{
    /** Sessions in these states mean the employee is busy (or unreachable) and cannot sit in a meeting. */
    private const BUSY = ['starting', 'running', 'waiting', 'blocked', 'interrupted'];

    private const ORIGIN = 'meeting-orchestrator';

    public function __construct(private EventPublisher $events, private EmployeeResponder $responder, private BudgetService $budget)
    {
    }

    /**
     * @param  array{title: string, goal: string, participants: list<string>, rounds?: int}  $d
     *
     * @throws MeetingProblem
     * @throws AuthorizationException
     */
    public function create(Project $project, array $d, User $by): Meeting
    {
        $codes = array_values($d['participants']);
        $people = Employee::whereIn('employee_id', $codes)->get()->keyBy('employee_id');
        foreach ($codes as $c) {
            if (! $people->has($c)) {
                throw new MeetingProblem("Unknown employee $c.", 'validation_failed', 422);
            }
        }
        foreach ($codes as $c) {
            if ($people[$c]->status !== 'active') {
                throw new MeetingProblem("$c is not an active employee.", 'validation_failed', 422);
            }
        }
        foreach ($codes as $c) {
            if (! ProjectAccess::check($people[$c], $project)) {
                throw new AuthorizationException();
            }
        }
        $this->assertNotBusy($people->pluck('id')->all());

        return DB::transaction(function () use ($project, $d, $by, $codes, $people) {
            $m = Meeting::create([
                'project_id' => $project->id, 'title' => $d['title'], 'goal' => $d['goal'], 'rounds' => $d['rounds'] ?? 2,
                'status' => 'planned', 'created_by' => $by->id,
            ]);
            foreach ($codes as $i => $c) {
                MeetingParticipant::create(['meeting_id' => $m->id, 'employee_id' => $people[$c]->id, 'position' => $i + 1]);
            }
            Audit::record('meeting.create', $m, 'allowed', ['project' => $project->key, 'participants' => $codes], $by->id);

            return $m;
        });
    }

    /** @throws MeetingProblem */
    public function start(Meeting $meeting, User $by): Meeting
    {
        return DB::transaction(function () use ($meeting, $by) {
            $m = Meeting::whereKey($meeting->id)->lockForUpdate()->firstOrFail();
            if ($m->status !== 'planned') {
                throw new MeetingProblem("Cannot start a {$m->status} meeting.", 'invalid_state');
            }
            $people = $this->people($m);
            $this->assertNotBusy($people->pluck('id')->all());
            if (! $this->budget->canStart(Project::findOrFail($m->project_id))) {
                throw new MeetingProblem('The project budget is exhausted.', 'budget_exceeded');
            }
            $m->update(['status' => 'running', 'started_at' => now()]);
            foreach ($people as $e) {
                $this->emit('employee.meeting.joined', $e, $m);
            }
            Audit::record('meeting.start', $m, 'allowed', [], $by->id);

            return $m;
        });
    }

    /**
     * Runs the next speaker's turn (or repeats a failed one when $retry).
     *
     * @return array{0: Meeting, 1: MeetingMessage}
     *
     * @throws MeetingProblem
     */
    public function advance(Meeting $meeting, bool $retry = false): array
    {
        return DB::transaction(function () use ($meeting, $retry) {
            $m = Meeting::whereKey($meeting->id)->lockForUpdate()->firstOrFail();
            if ($m->status !== 'running') {
                throw new MeetingProblem("The meeting is {$m->status}, not running.", 'invalid_state');
            }
            if ($retry && ! $m->last_error) {
                throw new MeetingProblem('There is no failed turn to retry.', 'invalid_state');
            }
            if (! $retry && $m->last_error) {
                throw new MeetingProblem('The meeting is paused after a failed turn; retry it.', 'paused');
            }
            $project = Project::findOrFail($m->project_id);
            if (! $this->budget->canStart($project)) {
                throw new MeetingProblem('The project budget is exhausted.', 'budget_exceeded');
            }
            $people = $this->people($m);
            $n = $people->count();
            $discussion = (int) $m->rounds * $n;
            $total = $discussion + 1; // the last turn is the facilitator's report
            $idx = (int) $m->current_turn;
            if ($idx >= $total) {
                throw new MeetingProblem('All turns have been taken.', 'invalid_state');
            }
            $isReport = $idx === $discussion;
            $speaker = $isReport ? $people[0] : $people[$idx % $n];
            $round = $isReport ? null : intdiv($idx, $n) + 1;

            // The floor passes: the previous speaker stops, this one starts (the office shows who is speaking while they think).
            if ($m->speaking_employee_id && ($prev = $people->firstWhere('id', $m->speaking_employee_id))) {
                $this->emit('employee.meeting.turn', $prev, $m, ['speaking' => false]);
            }
            $this->emit('employee.meeting.turn', $speaker, $m, ['speaking' => true]);
            $m->speaking_employee_id = $speaker->id;
            $m->last_error = null;

            $reply = $isReport ? $this->reportTurn($m, $speaker, $people) : $this->turn($m, $speaker, $people, (int) $round);
            $seq = (int) MeetingMessage::where('meeting_id', $m->id)->max('seq') + 1;
            $message = MeetingMessage::create([
                'meeting_id' => $m->id, 'seq' => $seq, 'kind' => $isReport ? 'report' : 'turn', 'round' => $round, 'employee_id' => $speaker->id, 'body' => $reply->text,
                'source' => $reply->source, 'status' => $reply->ok() ? 'ok' : 'failed', 'error' => $reply->error, 'cost_cents' => $reply->cents,
            ]);

            if (! $reply->ok()) {
                $m->last_error = $reply->error;
                $this->emit('employee.meeting.turn', $speaker, $m, ['speaking' => false]);
                $m->speaking_employee_id = null;
            } else {
                $m->current_turn = $idx + 1;
                if ($reply->cents > 0) {
                    $this->budget->record($project, $reply->cents, "meeting:{$m->id}:{$seq}");
                }
                if ($isReport) {
                    $this->storeReport($m, $reply);
                }
                if ($m->current_turn >= $total) {
                    $this->emit('employee.meeting.turn', $speaker, $m, ['speaking' => false]);
                    $this->finish($m, 'completed', $people);
                }
            }
            $m->save();

            return [$m, $message->load('employee:id,employee_id')];
        });
    }

    /** @throws MeetingProblem */
    public function cancel(Meeting $meeting, ?User $by, string $reason = 'cancelled'): Meeting
    {
        return DB::transaction(function () use ($meeting, $by, $reason) {
            $m = Meeting::whereKey($meeting->id)->lockForUpdate()->firstOrFail();
            if (! in_array($m->status, ['planned', 'running'], true)) {
                throw new MeetingProblem("Cannot cancel a {$m->status} meeting.", 'invalid_state');
            }
            $people = $this->people($m);
            if ($m->status === 'running') {
                if ($m->speaking_employee_id && ($s = $people->firstWhere('id', $m->speaking_employee_id))) {
                    $this->emit('employee.meeting.turn', $s, $m, ['speaking' => false]);
                }
                $this->finish($m, 'cancelled', $people);
            } else {
                $m->update(['status' => 'cancelled', 'ended_at' => now()]);
            }
            $m->save();
            Audit::record('meeting.cancel', $m, 'allowed', ['reason' => $reason], $by?->id);

            return $m;
        });
    }

    /**
     * A running meeting nobody has touched for a long time (e.g. paused after a failed turn and forgotten) must not keep
     * people "in a meeting" in the office forever: it is cancelled, which sends everyone back. Meetings that never started
     * put nobody in a room and are left alone.
     *
     * @return list<string> ids of the meetings cancelled
     */
    public function expireStale(int $minutes): array
    {
        $ids = Meeting::where('status', 'running')->where('updated_at', '<', now()->subMinutes($minutes))->pluck('id')->all();
        $done = [];
        foreach ($ids as $id) {
            try {
                $this->cancel(Meeting::findOrFail($id), null, 'stale');
                $done[] = $id;
            } catch (MeetingProblem) {
                continue; // finished or cancelled by someone meanwhile
            }
        }

        return $done;
    }

    /** Ends the meeting and sends everyone back to what they were doing. */
    private function finish(Meeting $m, string $status, Collection $people): void
    {
        $m->status = $status;
        $m->ended_at = now();
        $m->speaking_employee_id = null;
        foreach ($people as $e) {
            $this->emit('employee.meeting.left', $e, $m);
        }
    }

    private function turn(Meeting $m, Employee $speaker, Collection $people, int $round): Reply
    {
        if ($speaker->status !== 'active') {
            return Reply::failed('The speaker is not active.');
        }
        $who = $people->map(fn (Employee $e) => "{$e->employee_id} {$e->name} ({$e->role})")->implode('; ');
        $system = ChatService::systemFor($speaker)."\n\nYou are in a meeting titled \"{$m->title}\".\nGoal: {$m->goal}\nParticipants: {$who}\n"
            ."This is round {$round} of {$m->rounds}. Speak in at most about 120 words, build on what others said, and be concrete.";
        $system .= $this->notes($m, $speaker);
        $transcript = MeetingMessage::where('meeting_id', $m->id)->where('status', 'ok')->where('kind', 'turn')->orderBy('seq')->with('employee:id,employee_id,name')->get()
            ->map(fn (MeetingMessage $x) => "[{$x->employee->employee_id} {$x->employee->name}] {$x->body}")->implode("\n");
        $prompt = ($transcript !== '' ? "Meeting so far:\n{$transcript}\n\n" : "Nobody has spoken yet.\n\n")."It is your turn, {$speaker->name}.";
        // File text goes in the user part, never the system prompt, so a file cannot pose as instructions from the platform.
        $prompt .= $this->attachments($m);

        try {
            return $this->responder->reply($speaker, $system, [['role' => 'user', 'content' => $prompt]], 'meeting', ['goal' => $m->goal, 'title' => $m->title, 'round' => $round, 'meeting_id' => $m->id]);
        } catch (\Throwable $e) {
            report($e);

            return Reply::failed('The turn could not be produced.');
        }
    }

    /** Text files attached to the meeting (capped, marked untrusted) and a list of the rest; empty on any failure. */
    private function attachments(Meeting $m): string
    {
        try {
            return app(\App\Services\AttachmentPrompt::class)->forMeeting($m);
        } catch (\Throwable $e) {
            report($e);

            return '';
        }
    }

    /**
     * Vault notes for this turn, appended to the system prompt; empty on any failure. Runs inside advance()'s
     * transaction (which spans the LLM call), so MemoryPrompt guards itself with a savepoint and the vault is not
     * synced here (sync: false): the turn reads the current index; the next call outside a transaction syncs.
     */
    private function notes(Meeting $m, Employee $speaker): string
    {
        try {
            $s = app(MemoryPrompt::class)->section($speaker, Project::find($m->project_id), trim("{$m->title} {$m->goal}"), 'meeting_turn', $m->id, sync: false);

            return $s === '' ? '' : "\n\n".$s;
        } catch (\Throwable $e) {
            report($e);

            return '';
        }
    }

    /** The facilitator is asked for a JSON report. Whatever comes back is kept verbatim in the report row. */
    private function reportTurn(Meeting $m, Employee $facilitator, Collection $people): Reply
    {
        if ($facilitator->status !== 'active') {
            return Reply::failed('The facilitator is not active.');
        }
        $transcript = MeetingMessage::where('meeting_id', $m->id)->where('status', 'ok')->where('kind', 'turn')->orderBy('seq')->with('employee:id,employee_id,name')->get()
            ->map(fn (MeetingMessage $x) => "[{$x->employee->employee_id} {$x->employee->name}] {$x->body}")->implode("\n");
        $system = ChatService::systemFor($facilitator)."\n\nYou facilitated the meeting \"{$m->title}\" (goal: {$m->goal}). Write the decision report.\n"
            .'Reply with ONLY a JSON object: {"summary": string, "decisions": [string], "action_items": [{"title": string, "task_class": "coding" or "qa"}], "lessons": [{"title": string, "body": string, "scope": "project" or "org"}]} ("lessons" is optional: durable takeaways worth remembering). '
            .'At most '.ReportParser::MAX_ITEMS.' action items. Include only decisions and actions that were actually discussed.';

        try {
            return $this->responder->reply($facilitator, $system, [['role' => 'user', 'content' => "Transcript:\n{$transcript}\n\nWrite the report now."]], 'report', ['goal' => $m->goal, 'title' => $m->title, 'meeting_id' => $m->id]);
        } catch (\Throwable $e) {
            report($e);

            return Reply::failed('The report could not be produced.');
        }
    }

    /** A parsed report waits for the CEO; anything that does not parse becomes a draft a person must fix. */
    private function storeReport(Meeting $m, Reply $reply): void
    {
        $parsed = ReportParser::parse($reply->text);
        MeetingReport::updateOrCreate(['meeting_id' => $m->id], [
            'status' => $parsed ? 'pending_approval' : 'draft', 'summary' => $parsed['summary'] ?? '', 'decisions' => $parsed['decisions'] ?? [],
            'action_items' => $parsed['action_items'] ?? [], 'lessons' => $parsed['lessons'] ?? [], 'raw' => $reply->text, 'source' => $reply->source,
        ]);
    }

    /** @return Collection<int, Employee> participants in speaking order */
    private function people(Meeting $m): Collection
    {
        return $m->participants()->with('employee')->get()->map->employee->values();
    }

    /** @param  list<string>  $employeeIds */
    private function assertNotBusy(array $employeeIds): void
    {
        $busy = AgentSession::whereIn('employee_id', $employeeIds)->whereIn('status', self::BUSY)->with('employee:id,employee_id')->get();
        if ($busy->isNotEmpty()) {
            $codes = $busy->map(fn ($s) => $s->employee->employee_id)->unique()->implode(', ');
            throw new MeetingProblem("These employees are busy with an agent session: $codes.", 'employee_busy');
        }
    }

    /** Best effort: the database is the truth; the office may lag but a meeting never fails because the bus is down. */
    private function emit(string $type, Employee $e, Meeting $m, array $extra = []): void
    {
        try {
            $this->events->publish($type, $e->employee_id, ['meeting_id' => $m->id, 'title' => $m->title] + $extra, self::ORIGIN);
        } catch (\Throwable $ex) {
            report($ex);
        }
    }
}
