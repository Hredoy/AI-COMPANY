<?php

namespace App\Http\Controllers;

use App\Models\ApprovalRequest;
use App\Models\Project;
use App\Models\ProjectBudget;
use App\Services\Audit;
use App\Services\BudgetService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class BudgetController extends Controller
{
    public function __construct(private BudgetService $budgets)
    {
    }

    public function show(Project $project): JsonResponse
    {
        return response()->json(['data' => $this->budgets->status($project)]);
    }

    public function set(Request $request, Project $project): JsonResponse
    {
        $data = $request->validate([
            'limit_cents' => ['required', 'integer', 'min:1'],
            'alert_threshold_pct' => ['nullable', 'integer', 'between:1,100'],
            'increase_threshold_pct' => ['nullable', 'integer', 'between:0,1000'],
            'pause_on_exceed' => ['nullable', 'boolean'],
        ]);
        $existing = ProjectBudget::where('project_id', $project->id)->first();

        if ($existing && $data['limit_cents'] > $existing->limit_cents && $request->user()->role !== 'ceo') {
            $pct = (int) ceil(($data['limit_cents'] - $existing->limit_cents) * 100 / $existing->limit_cents);
            if ($pct > $existing->increase_threshold_pct) {
                $approval = ApprovalRequest::create([
                    'type' => 'budget_increase', 'status' => 'pending', 'subject_id' => $project->id,
                    'requested_by' => $request->user()->id, 'requested_by_type' => 'user',
                    'payload' => ['project_id' => $project->id, 'project_key' => $project->key, 'from' => (int) $existing->limit_cents, 'to' => $data['limit_cents'], 'increase_pct' => $pct],
                ]);
                Audit::record('budget.increase.request', $project, 'allowed', $approval->payload);

                return response()->json(['approval' => $approval], 202);
            }
        }

        $values = array_filter($data, fn ($v) => $v !== null);
        if ($existing) {
            if ($data['limit_cents'] > $existing->limit_cents) {
                $values['alert_sent'] = false;
            }
            $existing->update($values);
        } else {
            ProjectBudget::create(['project_id' => $project->id] + $values);
        }
        Audit::record('budget.set', $project, 'allowed', $values);

        return response()->json(['data' => $this->budgets->status($project)]);
    }

    public function spend(Request $request, Project $project): JsonResponse
    {
        $data = $request->validate(['cents' => ['required', 'integer', 'min:1'], 'idempotency_key' => ['required', 'string', 'max:120']]);
        $this->budgets->record($project, $data['cents'], $data['idempotency_key']);

        return response()->json(['data' => $this->budgets->status($project)]);
    }
}
