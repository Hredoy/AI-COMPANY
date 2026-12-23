<?php

namespace App\Http\Controllers;

use App\Models\Run;
use App\Models\Task;
use App\Models\Workspace;
use App\Services\Audit;
use App\Services\Computer;
use App\Services\Gateway;
use App\Services\Tenant;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/** Spoken to by the Windows helper on this PC, with its own token. */
class HelperController extends Controller
{
    public function ping()
    {
        return response()->noContent();
    }

    public function claim()
    {
        $claimed = null;
        Tenant::eachWorkspace(function (Workspace $workspace) use (&$claimed) {
            if ($claimed || $workspace->killed) {
                return;
            }
            $task = Task::where('team', 'computer')->where('status', 'planned')->orderBy('id')->first();
            if ($task && Task::whereKey($task->id)->where('status', 'planned')->update(['status' => 'running'])) {
                $claimed = ['workspace' => $workspace->id, 'id' => $task->id, 'goal' => $task->request];
            }
        });

        return $claimed ? response()->json($claimed) : response()->noContent();
    }

    public function step(Request $request, int $workspace, int $task)
    {
        $data = $request->validate([
            'window' => ['required', 'string', 'max:500'], 'width' => ['required', 'integer', 'between:1,4000'],
            'height' => ['required', 'integer', 'between:1,4000'], 'image' => ['required', 'string', 'max:5000000'],
            'projects' => ['array', 'max:50'], 'projects.*' => ['string', 'max:100'],
        ]);
        $png = base64_decode($data['image'], true);
        abort_unless($png !== false && str_starts_with($png, "\x89PNG"), 422, 'Expected a PNG screenshot.');

        return $this->within($workspace, fn () => DB::transaction(function () use ($data, $task) {
            DB::select('select pg_advisory_xact_lock(1)');
            $run = Computer::addStep(Task::findOrFail($task), $data['window'], $data['width'], $data['height'], $data['image'], $data['projects'] ?? []);

            return response()->json(['run' => $run->id], 201);
        }));
    }

    public function proposal(int $workspace, int $run)
    {
        return Tenant::run($workspace, function () use ($workspace, $run) {
            $run = Run::where('kind', 'computer')->findOrFail($run);

            return [
                'killed' => (bool) Workspace::findOrFail($workspace)->killed,
                'ended' => in_array(Task::findOrFail($run->task_id)->status, ['done', 'stopped', 'failed', 'needs_info'], true),
                'status' => $run->status,
                'error' => $run->error,
                'proposal' => $run->status === 'done' ? json_decode((string) $run->output, true) : null,
            ];
        });
    }

    public function result(Request $request, int $workspace, int $run)
    {
        $data = $request->validate(['outcome' => ['required', 'in:done,rejected,blocked,failed'], 'note' => ['nullable', 'string', 'max:4000']]);

        return Tenant::run($workspace, function () use ($data, $run) {
            $run = Run::where('kind', 'computer')->findOrFail($run);
            $run->update(['meta' => json_encode(['outcome' => $data['outcome'], 'note' => Gateway::clean($data['note'] ?? '', 4000)])]);
            Audit::log('computer.step', ['run' => $run->id, 'outcome' => $data['outcome']]);

            return ['ok' => true];
        });
    }

    public function end(Request $request, int $workspace, int $task)
    {
        $data = $request->validate(['status' => ['required', 'in:done,stopped,failed,needs_info'], 'note' => ['nullable', 'string', 'max:2000']]);

        return Tenant::run($workspace, function () use ($data, $task) {
            $task = Task::where('team', 'computer')->findOrFail($task);
            Run::where('task_id', $task->id)->where('status', 'queued')->update(['status' => 'stopped', 'finished_at' => now()]);
            Run::where('task_id', $task->id)->where('status', 'running')->update(['stop_requested' => true]);
            // Reported once: a second "end" for a finished task changes nothing.
            if (! in_array($task->status, ['done', 'stopped', 'failed', 'needs_info'], true)) {
                $note = Gateway::clean($data['note'] ?? '', 2000);
                $task->update(['status' => $data['status'], 'result' => $note]);
                Computer::report($task, $data['status'], $note);
            }

            return ['ok' => true];
        });
    }

    private function within(int $workspace, callable $work): mixed
    {
        return Tenant::run($workspace, function () use ($workspace, $work) {
            abort_if(Workspace::findOrFail($workspace)->killed, 423, 'The kill switch is on.');

            return $work();
        });
    }
}
