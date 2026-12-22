<?php

namespace Tests\Feature;

use Illuminate\Foundation\Testing\RefreshDatabase;
use PragmaRX\Google2FA\Google2FA;
use Tests\TestCase;

class AuthTest extends TestCase
{
    use RefreshDatabase;

    public function test_password_alone_does_not_log_in(): void
    {
        $this->owner();
        $this->postJson('/api/login', ['email' => 'owner@company.test', 'password' => 'test-password-123'])
            ->assertOk()->assertJsonPath('step', 'enroll');
        $this->getJson('/api/state')->assertUnauthorized();
    }

    public function test_enrol_then_log_in_and_a_code_cannot_be_reused(): void
    {
        $user = $this->owner();
        $totp = new Google2FA;
        $login = ['email' => $user->email, 'password' => 'test-password-123'];
        $secret = $this->postJson('/api/login', $login)->json('secret');
        $code = $totp->getCurrentOtp($secret);

        $this->postJson('/api/otp', ['otp' => $code])->assertOk();
        $this->getJson('/api/state')->assertOk()->assertJsonPath('profiles.0.name', 'codex');
        $this->postJson('/api/logout')->assertOk();

        $this->postJson('/api/login', $login)->assertJsonPath('step', 'otp')->assertJsonMissingPath('secret');
        $this->postJson('/api/otp', ['otp' => $code])->assertUnprocessable();
    }

    public function test_wrong_password_and_code_without_password_are_refused(): void
    {
        $this->owner();
        $this->postJson('/api/login', ['email' => 'owner@company.test', 'password' => 'nope'])->assertUnprocessable();
        $this->postJson('/api/otp', ['otp' => '000000'])->assertUnauthorized();
    }
}
