<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class AuthTest extends TestCase
{
    use RefreshDatabase;

    private function user(array $attrs = []): User
    {
        return User::factory()->create(array_merge(['password' => 'correct-horse-battery', 'role' => 'ceo'], $attrs));
    }

    public function test_login_returns_token(): void
    {
        $u = $this->user();
        $this->postJson('/api/v1/auth/login', ['email' => $u->email, 'password' => 'correct-horse-battery'])
            ->assertOk()->assertJsonStructure(['token', 'user' => ['id', 'email', 'role']]);
    }

    public function test_password_is_hashed_with_argon2id(): void
    {
        $u = $this->user();
        $this->assertStringStartsWith('$argon2id$', $u->fresh()->password);
        $this->assertTrue(Hash::check('correct-horse-battery', $u->fresh()->password));
    }

    public function test_wrong_password_returns_401_structured_error(): void
    {
        $u = $this->user();
        $this->postJson('/api/v1/auth/login', ['email' => $u->email, 'password' => 'nope'])
            ->assertStatus(401)->assertJsonPath('error.code', 'invalid_credentials')
            ->assertJsonStructure(['error' => ['code', 'message']]);
    }

    public function test_sixth_failed_attempt_in_a_minute_returns_429(): void
    {
        $u = $this->user();
        for ($i = 0; $i < 5; $i++) {
            $this->postJson('/api/v1/auth/login', ['email' => $u->email, 'password' => 'bad'])->assertStatus(401);
        }
        $this->postJson('/api/v1/auth/login', ['email' => $u->email, 'password' => 'bad'])
            ->assertStatus(429)->assertJsonPath('error.code', 'too_many_requests');
    }

    public function test_expired_token_returns_401_not_500(): void
    {
        $u = $this->user();
        $token = $u->createToken('t')->plainTextToken;
        $this->travel(9)->hours();
        $this->withToken($token)->getJson('/api/v1/auth/me')
            ->assertStatus(401)->assertJsonPath('error.code', 'unauthenticated');
    }

    public function test_me_requires_token(): void
    {
        $this->getJson('/api/v1/auth/me')->assertStatus(401)->assertJsonPath('error.code', 'unauthenticated');
    }

    public function test_me_returns_user_with_token_and_logout_revokes_it(): void
    {
        $u = $this->user();
        $token = $this->postJson('/api/v1/auth/login', ['email' => $u->email, 'password' => 'correct-horse-battery'])->json('token');
        $this->withToken($token)->getJson('/api/v1/auth/me')->assertOk()->assertJsonPath('user.email', $u->email);
        $this->withToken($token)->postJson('/api/v1/auth/logout')->assertNoContent();
        $this->assertDatabaseCount('personal_access_tokens', 0);
    }

    public function test_rotating_emails_from_one_ip_is_still_throttled(): void
    {
        $status = null;
        for ($i = 0; $i < 25; $i++) {
            $status = $this->postJson('/api/v1/auth/login', ['email' => "user$i@example.com", 'password' => 'bad'])->status();
            if ($status === 429) {
                break;
            }
        }
        $this->assertSame(429, $status, 'login must be throttled per IP regardless of email');
    }

    public function test_unauthenticated_request_without_json_accept_header_returns_401_not_500(): void
    {
        $this->get('/api/v1/auth/me', ['Accept' => 'text/html'])
            ->assertStatus(401)->assertJsonPath('error.code', 'unauthenticated');
    }
}
