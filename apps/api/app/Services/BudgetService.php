<?php

namespace App\Services;

use App\Models\ApprovalRequest;
use App\Models\Project;
use App\Models\ProjectBudget;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class BudgetService
{
    /** Records spend once per idempotency key using an atomic SQL increment. Returns false for a duplicate key. */
    public function record(Project $project, int $cents, string $idempotencyKey): bool
    {
        return DB::transaction(function () use ($project, $cents, $idempotencyKey) {
            $inserted = DB::table('budget_spend_entries')->insertOrIgnore([
                'id' => (string) Str::uuid(), 'project_id' => $project->id, 'idempotency_key' => $idempotencyKey, 'cents' => $cents,
            ]);
            if (! $inserted) {
                return false;
            }
            $row = DB::selectOne(
                'UPDATE project_budgets SET spent_cents = spent_cents + ?, updated_at = now() WHERE project_id = ? '
                .'RETURNING spent_cents, limit_cents, alert_threshold_pct',
                [$cents, $project->id],
            );
            if (! $row) {
                return true; // no budget configured: ledger entry only
            }
            $spent = (int) $row->spent_cents;
            $limit = (int) $row->limit_cents;
            if ($spent - $cents < $limit && $spent >= $limit) {
                Audit::record('budget.exceeded', $project, 'denied', ['spent_cents' => $spent, 'limit_cents' => $limit]);
            }
            if ($spent * 100 >= $limit * (int) $row->alert_threshold_pct
                && DB::table('project_budgets')->where('project_id', $project->id)->where('alert_sent', false)->update(['alert_sent' => true])) {
                Audit::record('budget.alert', $project, 'allowed', ['spent_cents' => $spent, 'limit_cents' => $limit]);
            }

            return true;
        });
    }

    public function canStart(Project $project): bool
    {
        $b = ProjectBudget::where('project_id', $project->id)->first();
        if (! $b || ! $b->pause_on_exceed) {
            return true;
        }

        return $b->spent_cents < $b->limit_cents;
    }

    public function status(Project $project): ?array
    {
        $b = ProjectBudget::where('project_id', $project->id)->first();
        if (! $b) {
            return null;
        }

        return [
            'limit_cents' => (int) $b->limit_cents,
            'spent_cents' => (int) $b->spent_cents,
            'remaining_cents' => max(0, (int) $b->limit_cents - (int) $b->spent_cents),
            'percent_used' => $b->limit_cents > 0 ? (int) floor($b->spent_cents * 100 / $b->limit_cents) : 0,
            'alert_threshold_pct' => (int) $b->alert_threshold_pct,
            'increase_threshold_pct' => (int) $b->increase_threshold_pct,
            'pause_on_exceed' => (bool) $b->pause_on_exceed,
            'can_start' => $this->canStart($project),
        ];
    }

    /** Idempotent. Applies the approved limit; returns false if the request was already rejected. */
    public function approveIncrease(ApprovalRequest $request, User $ceo): bool
    {
        return DB::transaction(function () use ($request, $ceo) {
            $req = ApprovalRequest::whereKey($request->id)->lockForUpdate()->first();
            if ($req->status === 'approved') {
                return true;
            }
            if ($req->status !== 'pending') {
                return false;
            }
            ProjectBudget::where('project_id', $req->payload['project_id'])->update(['limit_cents' => $req->payload['to'], 'alert_sent' => false]);
            $req->update(['status' => 'approved', 'decided_by' => $ceo->id, 'decided_at' => now()]);
            Audit::record('budget.increase.approve', Project::find($req->payload['project_id']), 'allowed', $req->payload, $ceo->id);

            return true;
        });
    }

    public function rejectIncrease(ApprovalRequest $request, User $ceo): void
    {
        DB::transaction(function () use ($request, $ceo) {
            $req = ApprovalRequest::whereKey($request->id)->lockForUpdate()->first();
            if ($req->status === 'pending') {
                $req->update(['status' => 'rejected', 'decided_by' => $ceo->id, 'decided_at' => now()]);
                Audit::record('budget.increase.reject', Project::find($req->payload['project_id']), 'denied', $req->payload, $ceo->id);
            }
        });
    }
}
