<?php

namespace App\Services\Meetings;

use App\Models\AgentSession;
use App\Models\Employee;
use App\Models\Meeting;
use App\Models\MeetingMessage;
use App\Models\MeetingParticipant;
use App\Models\Project;
use App\Models\User;
use App\Services\Audit;
use App\Services\BudgetService;
use App\Services\Chat\ChatService;
use App\Services\Chat\EmployeeResponder;
use App\Services\Chat\Reply;
use App\Services\EventPublisher;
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
            $total = (int) $m->rounds * $n;
            $idx = (int) $m->current_turn;
            if ($idx >= $total) {
                throw new MeetingProblem('All turns have been taken.', 'invalid_state');
            }
            $speaker = $people[$idx % $n];
            $round = intdiv($idx, $n) + 1;

            // The floor passes: the previous speaker stops, this one starts (the office shows who is speaking while they think).
            if ($m->speaking_employee_id && ($prev = $people->firstWhere('id', $m->speaking_employee_id))) {
                $this->emit('employee.meeting.turn', $prev, $m, ['speaking' => false]);
            }
            $this->emit('employee.meeting.turn', $speaker, $m, ['speaking' => true]);
            $m->speaking_employee_id = $speaker->id;
            $m->last_error = null;

            $reply = $this->turn($m, $speaker, $people, $round);
            $seq = (int) MeetingMessage::where('meeting_id', $m->id)->max('seq') + 1;
            $message = MeetingMessage::create([
                'meeting_id' => $m->id, 'seq' => $seq, 'kind' => 'turn', 'round' => $round, 'employee_id' => $speaker->id, 'body' => $reply->text,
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
    public function cancel(Meeting $meeting, User $by): Meeting
    {
        return DB::transaction(function () use ($meeting, $by) {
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
            Audit::record('meeting.cancel', $m, 'allowed', [], $by->id);

            return $m;
        });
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
        $transcript = MeetingMessage::where('meeting_id', $m->id)->where('status', 'ok')->where('kind', 'turn')->orderBy('seq')->with('employee:id,employee_id,name')->get()
            ->map(fn (MeetingMessage $x) => "[{$x->employee->employee_id} {$x->employee->name}] {$x->body}")->implode("\n");
        $prompt = ($transcript !== '' ? "Meeting so far:\n{$transcript}\n\n" : "Nobody has spoken yet.\n\n")."It is your turn, {$speaker->name}.";

        try {
            return $this->responder->reply($speaker, $system, [['role' => 'user', 'content' => $prompt]], 'meeting', ['goal' => $m->goal, 'title' => $m->title, 'round' => $round, 'meeting_id' => $m->id]);
        } catch (\Throwable $e) {
            report($e);

            return Reply::failed('The turn could not be produced.');
        }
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
