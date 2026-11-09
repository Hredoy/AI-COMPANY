<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use PragmaRX\Google2FA\Google2FA;
use Tests\TestCase;

class MfaTest extends TestCase
{
    use RefreshDatabase;

    private function enrolled(): array
    {
        $u = User::factory()->create(['password' => 'correct-horse-battery', 'role' => 'ceo']);
        $token = $u->createToken('t')->plainTextToken;
        $uri = $this->withToken($token)->postJson('/api/v1/auth/mfa/enroll')->json('otpauth_uri');
        parse_str(parse_url($uri, PHP_URL_QUERY), $q);
        $g = new Google2FA();
        $this->withToken($token)->postJson('/api/v1/auth/mfa/confirm', ['otp' => $g->getCurrentOtp($q['secret'])])->assertOk();
        return [$u->fresh(), $q['secret'], $g];
    }

    public function test_enroll_returns_otpauth_uri(): void
    {
        $u = User::factory()->create(['role' => 'ceo']);
        $this->actingAs($u, 'sanctum')->postJson('/api/v1/auth/mfa/enroll')
            ->assertOk()->assertJsonPath('otpauth_uri', fn ($v) => str_starts_with($v, 'otpauth://totp/'));
    }

    public function test_login_without_otp_issues_no_token(): void
    {
        [$u] = $this->enrolled();
        $this->postJson('/api/v1/auth/login', ['email' => $u->email, 'password' => 'correct-horse-battery'])
            ->assertStatus(401)->assertJsonPath('error.code', 'mfa_required')->assertJsonMissingPath('token');
    }

    public function test_login_with_valid_otp_succeeds(): void
    {
        [$u, $secret, $g] = $this->enrolled();
        $this->postJson('/api/v1/auth/login', ['email' => $u->email, 'password' => 'correct-horse-battery', 'otp' => $g->oathTotp($secret, $g->getTimestamp() + 1)])
            ->assertOk()->assertJsonStructure(['token']);
    }

    public function test_reused_otp_in_same_window_is_rejected(): void
    {
        [$u, $secret, $g] = $this->enrolled();
        $otp = $g->oathTotp($secret, $g->getTimestamp() + 1);
        $body = ['email' => $u->email, 'password' => 'correct-horse-battery', 'otp' => $otp];
        $this->postJson('/api/v1/auth/login', $body)->assertOk();
        $this->postJson('/api/v1/auth/login', $body)->assertStatus(401)->assertJsonPath('error.code', 'mfa_required');
    }
}
