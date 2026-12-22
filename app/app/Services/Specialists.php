<?php

namespace App\Services;

use App\Models\Message;
use App\Models\Run;
use App\Models\RunProfile;
use App\Models\Specialist;
use App\Models\Task;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/** A specialist is a reusable role. Its instructions never grant tool permissions. */
class Specialists
{
    public const BUILTINS = [
        'cto' => 'Technical direction, architecture and engineering quality.',
        'coo' => 'Operations, processes and delivery coordination.',
        'fde' => 'Customer discovery, solution delivery and cross-system engineering.',
        'researcher' => 'Investigate questions and compare evidence.',
        'backend engineer' => 'Server-side code, APIs and business logic.',
        'frontend engineer' => 'Web interfaces, accessibility and client-side behavior.',
        'QA and security reviewer' => 'Test plans, regressions and security reviews.',
        'process analyst' => 'Map workflows and identify process improvements.',
        'support agent' => 'Investigate customer issues and prepare support guidance.',
        'skill curator' => 'Identify recurring skill gaps and propose tested improvements.',
        'bookkeeper' => 'Review financial records, budgets and reconciliation.',
        'finance analyst' => 'Analyze costs, cash flow, forecasts and financial assumptions.',
        'marketing strategist' => 'Plan campaigns, positioning, audiences and marketing measurement.',
        'legal researcher' => 'Research legal questions and contract issues, flag jurisdiction and uncertainty for qualified review.',
        'business analyst' => 'Clarify business requirements, processes, risks and acceptance criteria.',
        'content writer' => 'Draft marketing and business communications.',
        'designer' => 'Design user journeys and visual interfaces.',
        'sales development' => 'Research prospects and draft sales qualification plans.',
        'compliance researcher' => 'Research compliance requirements and flag uncertainty.',
        'technical business analyst' => 'Requirements, acceptance criteria and business discovery.',
        'customer solutions architect' => 'Solution architecture and integration feasibility.',
        'forward-deployed engineer' => 'Build and validate customer-facing implementations.',
        'full-stack engineer' => 'End-to-end application development and testing.',
        'integration engineer' => 'APIs, webhooks and system synchronization.',
        'ai engineer' => 'AI workflows, retrieval and model evaluation.',
        'data engineer' => 'Data pipelines, quality and analytics infrastructure.',
        'devops engineer' => 'Infrastructure, CI/CD, monitoring and rollback.',
        'security engineer' => 'Access control, threat reviews and secure design.',
        'technical support engineer' => 'Technical incident investigation and handover.',
        'gtm engineer' => 'CRM, attribution and growth automation.',
        'sales engineer' => 'Technical demos, proposals and pre-sales validation.',
    ];

    public static function seed(int $workspace): void
    {
        foreach (self::BUILTINS as $name => $purpose) {
            Specialist::firstOrCreate(
                ['workspace_id' => $workspace, 'key' => Str::slug($name)],
                ['name' => $name, 'purpose' => $purpose, 'instructions' => $purpose, 'created_by' => 'builtin']
            );
        }
    }

    public static function roster(): string
    {
        return Specialist::approved()->orderBy('name')->get()->map(fn ($s) => "- {$s->key}: {$s->purpose}")->implode("\n") ?: 'None';
    }

    public static function create(string $name, string $purpose, string $instructions, string $by): Specialist
    {
        $name = trim(Gateway::clean($name, 60));
        $key = Str::slug($name);
        $purpose = trim(preg_replace('/\s+/u', ' ', Gateway::clean($purpose, 500)));
        $instructions = trim(Gateway::clean($instructions, 2000));
        abort_if(strlen($key) < 3 || strlen($key) > 80 || $purpose === '' || $instructions === '', 422, 'Provide a name, purpose and instructions.');

        return DB::transaction(function () use ($name, $key, $purpose, $instructions, $by) {
            DB::select('select pg_advisory_xact_lock(3)');
            if ($existing = Specialist::where('key', $key)->first()) {
                return $existing;
            }
            abort_if(Specialist::count() >= 50, 422, 'The specialist limit has been reached.');
            $specialist = Specialist::create([
                'workspace_id' => Tenant::id(), 'key' => $key, 'name' => $name,
                'purpose' => $purpose, 'instructions' => $instructions, 'created_by' => $by,
            ]);
            Audit::log('specialist.created', ['specialist' => $specialist->id, 'by' => $by]);

            return $specialist;
        });
    }

    /** Called once when Payel's intake result is recorded. */
    public static function route(Run $run, Task $task, mixed $routing): void
    {
        if (! is_array($routing)) {
            return;
        }
        $mode = $routing['mode'] ?? 'none';
        $reason = Gateway::clean($routing['reason'] ?? '', 500);
        $specialist = null;
        if ($mode === 'use') {
            $specialist = Specialist::approved()->where('key', Gateway::clean($routing['specialist'] ?? '', 80))->first();
        } elseif ($mode === 'create') {
            $name = Gateway::clean($routing['specialist'] ?? '', 60);
            $purpose = Gateway::clean($routing['purpose'] ?? '', 500);
            $instructions = Gateway::clean($routing['instructions'] ?? '', 2000);
            if (strlen(Str::slug($name)) < 3 || $purpose === '' || $instructions === '' || Specialist::count() >= 50) {
                Audit::log('specialist.creation_skipped', ['task' => $task->id]);

                return;
            }
            $specialist = self::create($name, $purpose, $instructions, 'payel');
            if (! $specialist->usable()) {
                Message::create(['workspace_id' => $task->workspace_id, 'task_id' => $task->id, 'role' => 'jarvis',
                    'text' => "Specialist proposed: {$specialist->name}. Approve it on the Specialists screen before it is used."]);

                return;
            }
        }
        if (! $specialist || ($routing['delegate'] ?? false) !== true) {
            return;
        }
        $profile = RunProfile::where('name', $run->profile)->firstOrFail();
        $prompt = Skills::prompt($specialist->name, $task->request.' '.$specialist->purpose)."\n\n"
            ."You are the {$specialist->name}. Purpose: {$specialist->purpose}\n"
            ."Role guidance: {$specialist->instructions}\nTask: {$task->request}\n"
            ."Goal: {$task->goal}\nSuccess test: {$task->success_test}\n"
            ."Answer in the user's language. Put the finished work in result.\n"
            .Context::memory($task->request)."\n".Gateway::PROMPT;
        $next = RunQueue::add($task, $profile, 'specialist', $prompt, [
            'specialist_id' => $specialist->id, 'reason' => $reason,
        ]);
        Audit::log('specialist.delegated', ['specialist' => $specialist->id, 'run' => $next->id, 'reason' => $reason]);
    }

    public static function record(Run $run, Task $task): void
    {
        $meta = json_decode((string) $run->meta, true) ?: [];
        $specialist = Specialist::find($meta['specialist_id'] ?? 0);
        $data = json_decode((string) $run->output, true);
        if ($run->status !== 'done' || ! is_array($data) || ! is_string($data['result'] ?? null)) {
            $task->update(['status' => $run->status === 'done' ? 'failed' : $run->status]);

            return;
        }
        $result = Gateway::clean($data['result']);
        $task->update(['status' => 'done', 'result' => $result]);
        Message::create(['workspace_id' => $task->workspace_id, 'task_id' => $task->id, 'role' => 'jarvis',
            'specialist_id' => $specialist?->id, 'text' => $result]);
        Gateway::propose($data['actions'] ?? [], $task);
    }
}
