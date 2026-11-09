<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\Config;
use Tests\TestCase;

class HealthTest extends TestCase
{
    public function test_health_ok_when_dependencies_up(): void
    {
        $this->getJson('/api/v1/health')
            ->assertOk()
            ->assertJsonPath('status', 'ok')
            ->assertJsonPath('checks.database', true);
    }

    public function test_health_degraded_when_database_unreachable(): void
    {
        Config::set('database.connections.pgsql.port', 1);
        Config::set('database.connections.pgsql.options', [\PDO::ATTR_TIMEOUT => 1]);
        \DB::purge('pgsql');

        $this->getJson('/api/v1/health')
            ->assertOk()
            ->assertJsonPath('status', 'degraded')
            ->assertJsonPath('checks.database', false);
    }
}
