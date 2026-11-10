<?php

namespace App\Http\Controllers;

use App\Services\Audit;
use App\Services\Llm\Redact;
use App\Services\Llm\WorkerClient;
use App\Services\Llm\WorkerFailure;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * The LLMs screen: connection status of every execution profile, a guided sign-in and a live test, all through the
 * worker-manager (it owns profiles.json and the vendor CLIs). Only whitelisted fields are forwarded and free text is
 * redacted; no secret is ever accepted, stored or returned here.
 */
class LlmController extends Controller
{
    public function __construct(private WorkerClient $worker)
    {
    }

    public function index(Request $request): JsonResponse
    {
        try {
            $refresh = $request->query('refresh') === '0' ? '0' : '1';
            $res = $this->worker->get("/profiles?refresh=$refresh");
        } catch (WorkerFailure $e) {
            return $this->fail($e);
        }

        return response()->json(['data' => array_values(array_map(fn ($p) => $this->profile((array) $p), (array) ($res['profiles'] ?? [])))]);
    }

    public function test(string $id): JsonResponse
    {
        try {
            $r = $this->worker->post("/profiles/$id/test", 75);
        } catch (WorkerFailure $e) {
            Audit::record('llm.test', null, 'allowed', ['profile' => $id, 'result' => $this->result($e)]);

            return $this->fail($e);
        }
        Audit::record('llm.test', null, 'allowed', ['profile' => $id, 'result' => 'ok']);

        return response()->json(['data' => [
            'ok' => true,
            'text' => mb_substr(Redact::text((string) ($r['text'] ?? '')), 0, 500),
            'ms' => max(0, (int) ($r['ms'] ?? 0)),
            'cents' => max(0, (int) ($r['cents'] ?? 0)),
            'simulated' => ($r['simulated'] ?? false) === true,
            'model' => isset($r['model']) && is_string($r['model']) ? mb_substr($r['model'], 0, 100) : null,
            'profile' => $id,
        ]]);
    }

    public function login(string $id): JsonResponse
    {
        try {
            $this->worker->post("/profiles/$id/login", 15);
        } catch (WorkerFailure $e) {
            Audit::record('llm.login.start', null, 'allowed', ['profile' => $id, 'result' => $this->result($e)]);

            return $this->fail($e);
        }
        Audit::record('llm.login.start', null, 'allowed', ['profile' => $id, 'result' => 'ok']);

        return response()->json(['data' => ['started' => true]]);
    }

    public function loginStatus(string $id): JsonResponse
    {
        try {
            $r = $this->worker->get("/profiles/$id/login", 15);
        } catch (WorkerFailure $e) {
            return $this->fail($e);
        }
        $url = isset($r['url']) && is_string($r['url']) && preg_match('#^https://[^\s\x00-\x1f\x7f]{1,2000}$#D', $r['url']) ? $r['url'] : null;

        return response()->json(['data' => [
            'running' => ($r['running'] ?? false) === true,
            'startedAt' => isset($r['startedAt']) ? (int) $r['startedAt'] : null,
            'url' => $url,
            'exitCode' => isset($r['exitCode']) ? (int) $r['exitCode'] : null,
        ]]);
    }

    private function fail(WorkerFailure $e): JsonResponse
    {
        return response()->json(['error' => ['code' => $e->errorCode, 'message' => $e->getMessage()]], $e->status);
    }

    private function result(WorkerFailure $e): string
    {
        return in_array($e->status, [404, 409, 422], true) ? 'refused' : 'failed';
    }

    /**
     * Whitelist of what the screen may show. Anything else the worker sends (including anything that looks like a secret) is dropped.
     *
     * @param  array<string,mixed>  $p
     * @return array<string,mixed>
     */
    private function profile(array $p): array
    {
        $str = fn ($k) => isset($p[$k]) && is_string($p[$k]) ? mb_substr($p[$k], 0, 300) : null;
        $fix = array_values(array_map(fn ($x) => mb_substr(Redact::text((string) $x), 0, 400), array_filter((array) ($p['fix'] ?? []), 'is_string')));
        $models = [];
        foreach ((array) ($p['models'] ?? []) as $k => $v) {
            if (is_string($k) && is_string($v)) {
                $models[mb_substr($k, 0, 30)] = mb_substr($v, 0, 100);
            }
        }

        return [
            'id' => $str('id'), 'name' => Redact::text((string) $str('name')), 'kind' => $str('kind'), 'authMode' => $str('authMode'),
            'enabled' => ($p['enabled'] ?? false) === true, 'fallbackOnly' => ($p['fallbackOnly'] ?? false) === true,
            'baseUrl' => $str('baseUrl'), 'model' => $str('model'), 'models' => $models,
            'apiKeyEnv' => $str('apiKeyEnv'), 'apiKeyPresent' => is_bool($p['apiKeyPresent'] ?? null) ? $p['apiKeyPresent'] : null,
            'configDir' => $str('configDir'), 'maxConcurrent' => (int) ($p['maxConcurrent'] ?? 0),
            'allowedTaskClasses' => array_values(array_filter((array) ($p['allowedTaskClasses'] ?? []), 'is_string')),
            'active' => (int) ($p['active'] ?? 0), 'coolingUntil' => isset($p['coolingUntil']) ? (int) $p['coolingUntil'] : null,
            'status' => ($p['status'] ?? '') === 'connected' ? 'connected' : 'problem', 'ok' => ($p['ok'] ?? false) === true,
            'reason' => isset($p['reason']) && is_string($p['reason']) ? mb_substr(Redact::text($p['reason']), 0, 500) : null,
            'loginExpiresAt' => $str('loginExpiresAt'), 'plan' => $str('plan'), 'checkedAt' => $str('checkedAt'),
            'fix' => $fix, 'canSignIn' => ($p['canSignIn'] ?? false) === true,
        ];
    }
}
