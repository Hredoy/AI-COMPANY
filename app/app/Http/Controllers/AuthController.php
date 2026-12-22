<?php

namespace App\Http\Controllers;

use App\Models\User;
use App\Services\Audit;
use App\Services\Tenant;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Validation\ValidationException;
use PragmaRX\Google2FA\Google2FA;

class AuthController extends Controller
{
    /** Step 1: password. Nobody is logged in until the one-time code is also right. */
    public function login(Request $request, Google2FA $totp)
    {
        $data = $request->validate(['email' => ['required', 'email'], 'password' => ['required', 'string']]);
        if (! Auth::validate($data)) {
            throw ValidationException::withMessages(['email' => 'Wrong email or password.']);
        }
        $user = User::where('email', $data['email'])->firstOrFail();
        $request->session()->put(['pending_user' => $user->id, 'pending_at' => now()->timestamp]);

        if ($user->mfa_enabled) {
            return ['step' => 'otp'];
        }
        $user->update(['mfa_secret' => $totp->generateSecretKey(32)]);

        return ['step' => 'enroll', 'secret' => $user->mfa_secret];
    }

    public function otp(Request $request, Google2FA $totp)
    {
        $data = $request->validate(['otp' => ['required', 'digits:6']]);
        $user = User::find($request->session()->get('pending_user'));
        $fresh = now()->timestamp - (int) $request->session()->get('pending_at') < 300;
        abort_unless($fresh && $user && $user->mfa_secret, 401, 'Log in with your password first.');

        // Per account, so changing address or session gives no extra guesses.
        $key = 'otp:'.$user->id;
        abort_if(RateLimiter::tooManyAttempts($key, 5), 429, 'Too many wrong codes. Try again in 15 minutes.');

        // verifyKeyNewer rejects a code that was already used.
        $step = $totp->verifyKeyNewer($user->mfa_secret, $data['otp'], (int) $user->mfa_last_step);
        if ($step === false) {
            RateLimiter::hit($key, 900);
            Tenant::run($user->workspace_id, fn () => Audit::log('login.wrong_code'));
            throw ValidationException::withMessages(['otp' => 'Wrong code.']);
        }
        RateLimiter::clear($key);
        $user->update(['mfa_enabled' => true, 'mfa_last_step' => $step]);
        Auth::login($user);
        $request->session()->forget(['pending_user', 'pending_at']);
        $request->session()->regenerate();

        return ['ok' => true];
    }

    public function logout(Request $request)
    {
        Auth::guard('web')->logout();
        $request->session()->invalidate();
        $request->session()->regenerateToken();

        return ['ok' => true];
    }
}
