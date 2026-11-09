<?php

namespace App\Services\Meetings;

use App\Models\Meeting;
use App\Models\MeetingReport;
use App\Models\Project;
use App\Models\User;
use App\Services\Audit;
use App\Services\Memory\MemoryService;
use App\Services\TaskActor;
use App\Services\TaskService;
use Illuminate\Support\Facades\DB;

/**
 * Decisions on a meeting report. Nothing a meeting "decided" becomes a task until the CEO approves the report,
 * and approving twice never creates twice.
 */
class ReportService
{
    public function __construct(private TaskService $tasks)
    {
    }

    /** A person fixes or rewrites the report before it is decided. @throws MeetingProblem */
    public function edit(Meeting $meeting, array $data, User $by): MeetingReport
    {
        return DB::transaction(function () use ($meeting, $data, $by) {
            $r = $this->locked($meeting);
            if (in_array($r->status, ['approved', 'rejected'], true)) {
                throw new MeetingProblem("The report is already {$r->status}; it can no longer be edited.", 'invalid_state');
            }
            $clean = ReportParser::normalise($data);
            if (! $clean) {
                throw new MeetingProblem('The report is not valid.', 'validation_failed', 422);
            }
            $r->update(['status' => 'pending_approval', 'summary' => $clean['summary'], 'decisions' => $clean['decisions'], 'action_items' => $clean['action_items'], 'source' => 'human']);
            Audit::record('meeting.report.edit', $meeting, 'allowed', [], $by->id);

            return $r->refresh();
        });
    }

    /** @throws MeetingProblem */
    public function approve(Meeting $meeting, User $ceo): MeetingReport
    {
        $report = DB::transaction(function () use ($meeting, $ceo) {
            $r = $this->locked($meeting);
            if ($r->status === 'approved') {
                return $r; // idempotent: the same tasks, nothing new
            }
            if ($r->status !== 'pending_approval') {
                throw new MeetingProblem("The report is {$r->status}, so it cannot be approved.", 'report_not_ready');
            }
            $project = Project::findOrFail($meeting->project_id);
            $ids = [];
            foreach ($r->action_items ?? [] as $item) {
                $task = $this->tasks->create($project, [
                    'title' => $item['title'], 'task_class' => $item['task_class'],
                    'description' => "From the meeting \"{$meeting->title}\" (approved by the CEO).\nDecision context: {$r->summary}",
                ], $ceo, 'meeting');
                $this->tasks->event($task, 'from_meeting', null, 'created', TaskActor::user($ceo->role, $ceo->id), ['meeting_id' => $meeting->id]);
                $ids[] = $task->id;
            }
            $r->update(['status' => 'approved', 'decided_by' => $ceo->id, 'decided_at' => now(), 'created_task_ids' => $ids]);
            Audit::record('meeting.report.approve', $meeting, 'allowed', ['tasks' => count($ids)], $ceo->id);

            return $r->refresh();
        });

        // After commit, best-effort and idempotent (dedupe keys), so a repeat approve or a vault failure changes nothing.
        $this->remember($meeting, $report, $ceo);

        return $report;
    }

    private function remember(Meeting $meeting, MeetingReport $r, User $ceo): void
    {
        try {
            $memory = app(MemoryService::class);
            foreach (array_values($r->decisions ?? []) as $i => $decision) {
                $memory->capture([
                    'kind' => 'decision', 'title' => mb_substr((string) $decision, 0, 120), 'body' => (string) $decision,
                    'scope' => 'project', 'project_id' => $meeting->project_id, 'created_by' => 'ceo:'.$ceo->id, 'confidence' => 0.8,
                    'source_refs' => ["meeting:{$meeting->id}"], 'dedupe_key' => "decision:{$meeting->id}:{$i}",
                ]);
            }
            $lessons = ReportParser::normalise(['summary' => 'x'] + ['lessons' => $r->lessons ?? []])['lessons'] ?? [];
            foreach ($lessons as $i => $l) {
                $memory->capture([
                    'kind' => 'lesson', 'title' => $l['title'], 'body' => $l['body'], 'scope' => $l['scope'],
                    'project_id' => $meeting->project_id, 'created_by' => "meeting:{$meeting->id}", 'confidence' => 0.5,
                    'source_refs' => ["meeting:{$meeting->id}"], 'dedupe_key' => "lesson:{$meeting->id}:{$i}",
                ]);
            }
        } catch (\Throwable $e) {
            try {
                report($e);
            } catch (\Throwable) {
            }
        }
    }

    /** @throws MeetingProblem */
    public function reject(Meeting $meeting, ?string $reason, User $ceo): MeetingReport
    {
        return DB::transaction(function () use ($meeting, $reason, $ceo) {
            $r = $this->locked($meeting);
            if ($r->status === 'rejected') {
                return $r;
            }
            if ($r->status === 'approved') {
                throw new MeetingProblem('The report was already approved and its tasks exist.', 'invalid_state');
            }
            $r->update(['status' => 'rejected', 'decided_by' => $ceo->id, 'decided_at' => now()]);
            Audit::record('meeting.report.reject', $meeting, 'denied', ['reason' => $reason], $ceo->id);

            return $r->refresh();
        });
    }

    private function locked(Meeting $meeting): MeetingReport
    {
        $r = MeetingReport::where('meeting_id', $meeting->id)->lockForUpdate()->first();
        if (! $r) {
            throw new MeetingProblem('This meeting has no report yet.', 'report_not_ready');
        }

        return $r;
    }
}
