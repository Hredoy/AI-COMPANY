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

    public function test_five_wrong_codes_lock_the_account_even_with_the_right_one(): void
    {
        $user = $this->owner();
        $login = ['email' => $user->email, 'password' => 'test-password-123'];
        $secret = $this->postJson('/api/login', $login)->json('secret');
        $totp = new Google2FA;
        $wrong = $totp->getCurrentOtp($secret) === '000000' ? '111111' : '000000';

        foreach (range(1, 5) as $i) {
            // A new address each time: the limit must not depend on it.
            $this->withServerVariables(['REMOTE_ADDR' => "10.0.0.$i"])
                ->postJson('/api/otp', ['otp' => $wrong])->assertUnprocessable();
        }
        $this->postJson('/api/otp', ['otp' => $totp->getCurrentOtp($secret)])->assertStatus(429);
    }

    public function test_every_screen_address_serves_the_app(): void
    {
        $this->withoutVite();
        foreach (['/', '/overview', '/skills', '/approvals', '/memory', '/runs'] as $path) {
            $this->get($path)->assertOk()->assertViewIs('app');
        }
        $this->get('/nothing')->assertNotFound();
    }

    public function test_the_password_step_expires(): void
    {
        $user = $this->owner();
        $secret = $this->postJson('/api/login', ['email' => $user->email, 'password' => 'test-password-123'])->json('secret');
        $this->travel(6)->minutes();
        $this->postJson('/api/otp', ['otp' => (new Google2FA)->getCurrentOtp($secret)])->assertUnauthorized();
    }

    public function test_wrong_password_and_code_without_password_are_refused(): void
    {
        $this->owner();
        $this->postJson('/api/login', ['email' => 'owner@company.test', 'password' => 'nope'])->assertUnprocessable();
        $this->postJson('/api/otp', ['otp' => '000000'])->assertUnauthorized();
    }
}
