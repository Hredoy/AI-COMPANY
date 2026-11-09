<?php

namespace App\Http\Controllers;

use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use PragmaRX\Google2FA\Google2FA;

class MfaController extends Controller
{
    public function enroll(Request $request, Google2FA $g): JsonResponse
    {
        $user = $request->user();
        abort_if($user->mfa_enabled, 409, 'MFA is already enabled.');

        $secret = $g->generateSecretKey(32);
        $user->forceFill(['mfa_secret' => $secret, 'mfa_enabled' => false, 'mfa_last_step' => null])->save();

        return response()->json(['otpauth_uri' => $g->getQRCodeUrl(config('app.name'), $user->email, $secret)]);
    }

    public function confirm(Request $request, Google2FA $g): JsonResponse
    {
        $data = $request->validate(['otp' => ['required', 'string', 'size:6']]);
        $user = $request->user();
        abort_if(! $user->mfa_secret, 409, 'Start enrollment first.');

        $step = $g->verifyKeyNewer($user->mfa_secret, $data['otp'], $user->mfa_last_step, 1);
        if ($step === false) {
            return response()->json(['error' => ['code' => 'invalid_otp', 'message' => 'Invalid code.']], 422);
        }
        $user->forceFill(['mfa_enabled' => true, 'mfa_last_step' => $step])->save();

        return response()->json(['mfa_enabled' => true]);
    }
}
