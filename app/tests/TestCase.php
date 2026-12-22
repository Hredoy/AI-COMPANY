<?php

namespace Tests;

use App\Models\User;
use App\Services\Setup;
use App\Services\Tenant;
use Illuminate\Foundation\Testing\TestCase as BaseTestCase;

abstract class TestCase extends BaseTestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        config(['app.runner_token' => 'test-runner-token']);
    }

    protected function tearDown(): void
    {
        Tenant::set(null);
        parent::tearDown();
    }

    protected function owner(string $email = 'owner@company.test'): User
    {
        return Setup::owner('Owner', $email, 'test-password-123');
    }

    protected function runner(string $path, array $data = [])
    {
        return $this->withToken('test-runner-token')->postJson("/runner/$path", $data);
    }
}
