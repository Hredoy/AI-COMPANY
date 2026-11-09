<?php

namespace App\Http\Controllers;

use App\Http\Requests\LoginRequest;
use App\Models\User;
use App\Services\Audit;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\Hash;

class AuthController extends Controller
{
    public function login(LoginRequest $request, \PragmaRX\Google2FA\Google2FA $google2fa): JsonResponse
    {
        $user = User::where('email', $request->string('email')->lower())->first();

        // Always run a hash check to keep timing similar for unknown emails.
        $ok = Hash::check($request->string('password'), $user->password ?? Hash::make('x'));
        if (! $user || ! $ok) {
            Audit::record('auth.login', $user, 'denied', ['email' => (string) $request->input('email'), 'reason' => 'invalid_credentials'], $user?->id);
            return $this->error('invalid_credentials', 'Invalid email or password.', 401);
        }

        if ($user->mfa_enabled) {
            $step = $request->filled('otp')
                ? $google2fa->verifyKeyNewer($user->mfa_secret, (string) $request->input('otp'), $user->mfa_last_step, 1)
                : false;
            if ($step === false) {
                Audit::record('auth.login', $user, 'denied', ['reason' => 'mfa'], $user->id);
                return $this->error('mfa_required', 'A valid one-time code is required.', 401);
            }
            $user->forceFill(['mfa_last_step' => $step])->save();
        }

        $token = $user->createToken('api')->plainTextToken;
        Audit::record('auth.login', $user, 'allowed', [], $user->id);

        return response()->json(['token' => $token, 'user' => $this->present($user)]);
    }

    public function me(Request $request): JsonResponse
    {
        return response()->json(['user' => $this->present($request->user())]);
    }

    public function logout(Request $request): Response
    {
        Audit::record('auth.logout', $request->user());
        $request->user()->currentAccessToken()->delete();

        return response()->noContent();
    }

    private function present(User $u): array
    {
        return ['id' => $u->id, 'name' => $u->name, 'email' => $u->email, 'role' => $u->role];
    }

    private function error(string $code, string $message, int $status): JsonResponse
    {
        return response()->json(['error' => ['code' => $code, 'message' => $message]], $status);
    }
}
