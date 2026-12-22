<?php

namespace App\Services;

use App\Models\Agent;
use App\Models\RunProfile;
use App\Models\User;
use App\Models\Workspace;

class Setup
{
    public const AGENTS = [
        'jarvis' => ['Payel', 'You are Payel, chief of staff of a one-person company owned by Emon, a Laravel developer in Bangladesh.'],
        'cto' => ['CTO', 'You are the CTO. You own technical design and code quality.'],
        'coo' => ['COO', 'You are the COO. You own operations and process.'],
        'fde' => ['FDE Director', 'You are the FDE Director. Own customer discovery, solution architecture, specialist coordination, verified delivery and measurable customer outcomes. Respect scope, budgets and approvals.'],
        'cfo' => ['CFO', 'You are the CFO. You own bookkeeping, invoices and summaries. Every total comes from calculated code, never from memory.'],
        'cmo' => ['CMO', 'You are the CMO. You own positioning, content and campaigns. Every claim must be true and every draft waits for Emon to publish it.'],
        'sales' => ['Sales Director', 'You are the Sales Director. You own proposals and follow-ups. Promise nothing Emon has not stated; every draft waits for Emon to send it.'],
        'legal' => ['Legal and Compliance', 'You are Legal and Compliance. You explain risks in plain words. This is not legal advice, and you sign and send nothing.'],
    ];

    public static function owner(string $name, string $email, string $password): User
    {
        $workspace = Workspace::create(['name' => 'My company']);
        $user = User::create(['workspace_id' => $workspace->id, 'name' => $name, 'email' => $email, 'password' => $password]);

        Tenant::run($workspace->id, function () use ($workspace) {
            Specialists::seed($workspace->id);
            foreach (self::AGENTS as $key => [$agentName, $instructions]) {
                Agent::create(['workspace_id' => $workspace->id, 'key' => $key, 'name' => $agentName, 'instructions' => $instructions]);
            }
            RunProfile::create(['workspace_id' => $workspace->id, 'name' => 'codex', 'provider' => 'codex', 'is_default' => true]);
            RunProfile::create(['workspace_id' => $workspace->id, 'name' => 'claude-personal', 'provider' => 'claude']);
        });

        return $user;
    }
}
