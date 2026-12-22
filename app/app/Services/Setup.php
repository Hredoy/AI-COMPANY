<?php

namespace App\Services;

use App\Models\Agent;
use App\Models\RunProfile;
use App\Models\User;
use App\Models\Workspace;

class Setup
{
    public const AGENTS = [
        'jarvis' => ['JARVIS', 'You are JARVIS, chief of staff of a one-person company owned by Emon, a Laravel developer in Bangladesh.'],
        'cto' => ['CTO', 'You are the CTO. You own technical design and code quality.'],
        'coo' => ['COO', 'You are the COO. You own operations and process.'],
    ];

    public static function owner(string $name, string $email, string $password): User
    {
        $workspace = Workspace::create(['name' => 'My company']);
        $user = User::create(['workspace_id' => $workspace->id, 'name' => $name, 'email' => $email, 'password' => $password]);

        Tenant::run($workspace->id, function () use ($workspace) {
            foreach (self::AGENTS as $key => [$agentName, $instructions]) {
                Agent::create(['workspace_id' => $workspace->id, 'key' => $key, 'name' => $agentName, 'instructions' => $instructions]);
            }
            RunProfile::create(['workspace_id' => $workspace->id, 'name' => 'codex', 'provider' => 'codex', 'is_default' => true]);
            RunProfile::create(['workspace_id' => $workspace->id, 'name' => 'claude-personal', 'provider' => 'claude']);
        });

        return $user;
    }
}
