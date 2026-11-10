import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { childEnv, loadProfiles, modelFor } from './profiles.js';
import { preflight, type ExecFn } from './preflight.js';

const sub = { id: 'claude-aico', name: 'Claude AICO', kind: 'claude-code', authMode: 'subscription', configDir: 'E:\\profiles\\aico', allowedTaskClasses: ['coding', 'qa'], priority: 1, enabled: true };
const apiKey = { id: 'claude-api', name: 'Claude API', kind: 'claude-code', authMode: 'api_key', apiKeyEnv: 'AICO_CLAUDE_KEY', allowedTaskClasses: ['coding'], priority: 2, enabled: true };

describe('profiles', () => {
  it('loads_valid_profiles_with_default_concurrency', () => {
    const [a, b] = loadProfiles({ profiles: [sub, apiKey] });
    expect(a!.maxConcurrent).toBe(1);
    expect(b!.maxConcurrent).toBe(3);
    expect(loadProfiles({ profiles: [{ ...sub, maxConcurrent: 2 }] })[0]!.maxConcurrent).toBe(2);
  });

  it('rejects_profiles_containing_secret_like_fields_or_literal_keys', () => {
    for (const extra of [{ token: 'x' }, { apiKey: 'sk-ant-abc' }, { password: 'p' }, { authToken: 'a' }, { secret: 's' }, { oauthToken: 'o' }, { credentials: {} }]) {
      expect(() => loadProfiles({ profiles: [{ ...sub, ...extra }] }), JSON.stringify(extra)).toThrow(/secret|credential|not allowed/i);
    }
    for (const lit of ['sk-ant-api03-abcdef', 'sk-proj-123', 'my key', 'lower_case', '']) {
      expect(() => loadProfiles({ profiles: [{ ...apiKey, apiKeyEnv: lit }] }), lit).toThrow();
    }
    expect(() => loadProfiles({ profiles: [{ ...sub, configDir: undefined }] })).toThrow(/configDir/);
    expect(() => loadProfiles({ profiles: [{ ...sub, kind: 'bard' }] })).toThrow();
    expect(() => loadProfiles({ profiles: [sub, sub] })).toThrow(/duplicate/i);
  });

  it('subscription_env_strips_api_key_auth_token_and_cloud_flags_and_sets_config_dir', () => {
    const base = {
      Path: 'C:\\bin', SystemRoot: 'C:\\Windows', ANTHROPIC_API_KEY: 'k', ANTHROPIC_AUTH_TOKEN: 't', CLAUDE_CODE_OAUTH_TOKEN: 'o',
      CLAUDE_CODE_USE_BEDROCK: '1', CLAUDE_CODE_USE_VERTEX: '1', AWS_ACCESS_KEY_ID: 'a', GITHUB_TOKEN: 'g',
    };
    const env = childEnv(loadProfiles({ profiles: [sub] })[0]!, base);
    expect(env).toEqual({ Path: 'C:\\bin', SystemRoot: 'C:\\Windows', CLAUDE_CONFIG_DIR: 'E:\\profiles\\aico' });
  });

  it('api_key_env_passes_only_the_named_variable', () => {
    const base = { Path: 'C:\\bin', AICO_CLAUDE_KEY: 'sk-real', ANTHROPIC_API_KEY: 'other', ANTHROPIC_AUTH_TOKEN: 't', OPENAI_API_KEY: 'x' };
    const env = childEnv(loadProfiles({ profiles: [apiKey] })[0]!, base);
    expect(env).toEqual({ Path: 'C:\\bin', ANTHROPIC_API_KEY: 'sk-real' });
    expect(() => childEnv(loadProfiles({ profiles: [apiKey] })[0]!, { Path: 'x' })).toThrow(/AICO_CLAUDE_KEY/);
  });

  it('no_code_path_reads_credentials_files', () => {
    const dir = new URL('.', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.ts') && !n.endsWith('.test.ts'))) {
      const src = readFileSync(join(dir, f), 'utf8');
      expect(src, f).not.toMatch(/\.credentials\.json|auth\.json|\.claude\.json/);
    }
  });
});

const now = Date.parse('2026-11-09T10:00:00Z');
const execWith = (code: number, stdout: string): ExecFn => async () => ({ code, stdout });
const profile = loadProfiles({ profiles: [sub] })[0]!;

describe('preflight', () => {
  it('preflight_ok_when_logged_in_and_not_expiring', async () => {
    const out = JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', loginExpiresAt: '2026-11-10T12:00:00Z', subscriptionType: 'pro', email: 'a@b.c' });
    const r = await preflight(profile, execWith(0, out), { now });
    expect(r).toEqual({ ok: true, loginExpiresAt: '2026-11-10T12:00:00Z', plan: 'pro' });
    expect(JSON.stringify(r)).not.toContain('a@b.c');
  });

  it('preflight_says_the_cli_is_not_installed_when_the_binary_is_missing (exit 127)', async () => {
    const r = await preflight(profile, execWith(127, ''), { now });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/not installed|not on PATH/i);
    const codex = loadProfiles({ profiles: [{ ...sub, id: 'cx', kind: 'codex' }] })[0]!;
    expect((await preflight(codex, execWith(127, ''), { now })).reason).toMatch(/not installed|not on PATH/i);
  });
  it('preflight_refuses_logged_out', async () => {
    const r = await preflight(profile, execWith(1, JSON.stringify({ loggedIn: false, authMethod: 'none', loginExpiresAt: null })), { now });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/not logged in/i);
  });

  it('preflight_refuses_login_expiring_within_2h_with_clear_reason', async () => {
    const r = await preflight(profile, execWith(0, JSON.stringify({ loggedIn: true, loginExpiresAt: '2026-11-09T11:30:00Z', subscriptionType: 'pro' })), { now });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/expires/i);
    expect(r.reason).toContain('2026-11-09T11:30:00');
    expect(r.loginExpiresAt).toBe('2026-11-09T11:30:00Z');
    const already = await preflight(profile, execWith(0, JSON.stringify({ loggedIn: true, loginExpiresAt: '2026-11-09T09:00:00Z' })), { now });
    expect(already.ok).toBe(false);
  });

  it('preflight_treats_unparseable_status_as_not_ok', async () => {
    expect((await preflight(profile, execWith(0, 'not json'), { now })).ok).toBe(false);
    expect((await preflight(profile, execWith(0, ''), { now })).ok).toBe(false);
    expect((await preflight(profile, async () => { throw new Error('spawn ENOENT'); }, { now })).ok).toBe(false);
  });

  it('api_key_profile_needs_its_env_var_and_makes_no_exec_call', async () => {
    const p = loadProfiles({ profiles: [apiKey] })[0]!;
    const exec: ExecFn = async () => { throw new Error('must not run'); };
    expect((await preflight(p, exec, { now, baseEnv: { AICO_CLAUDE_KEY: 'k' } })).ok).toBe(true);
    expect((await preflight(p, exec, { now, baseEnv: {} })).ok).toBe(false);
  });

  it('exec_receives_only_the_profile_env', async () => {
    let seen: Record<string, string> | undefined;
    await preflight(profile, async (_args, env) => { seen = env; return { code: 1, stdout: '{"loggedIn":false}' }; }, { now, baseEnv: { Path: 'p', ANTHROPIC_API_KEY: 'k' } });
    expect(seen).toEqual({ Path: 'p', CLAUDE_CONFIG_DIR: 'E:\\profiles\\aico' });
  });
});

const gw = { id: 'omniroute', name: 'OmniRoute', kind: 'claude-code', authMode: 'api_key', apiKeyEnv: 'OMNIROUTE_API_KEY', baseUrl: 'http://localhost:20128', allowedTaskClasses: ['coding', 'qa'], models: { coding: 'auto/coding', qa: 'auto/fast' }, model: 'auto' };

describe('gateway profiles (OmniRoute)', () => {
  it('loads_a_gateway_profile_with_models_per_class', () => {
    const p = loadProfiles({ profiles: [gw] })[0]!;
    expect(p).toMatchObject({ baseUrl: 'http://localhost:20128', model: 'auto', models: { coding: 'auto/coding', qa: 'auto/fast' }, fallbackOnly: false });
    expect(loadProfiles({ profiles: [{ ...gw, baseUrl: 'http://127.0.0.1:20128/' }] })[0]!.baseUrl).toBe('http://127.0.0.1:20128');
    expect(loadProfiles({ profiles: [{ ...gw, fallbackOnly: true }] })[0]!.fallbackOnly).toBe(true);
  });

  it('rejects_unsafe_base_urls_and_bad_models', () => {
    for (const baseUrl of ['http://gateway.example.com', 'ftp://localhost', 'not a url', 'https://user:pw@gw.example.com', 'https://gw.example.com/?key=abc', 'https://gw.example.com/#x']) {
      expect(() => loadProfiles({ profiles: [{ ...gw, baseUrl }] }), baseUrl).toThrow(/baseUrl/);
    }
    expect(() => loadProfiles({ profiles: [{ ...gw, authMode: 'subscription', configDir: 'E:\\x', apiKeyEnv: undefined }] })).toThrow(/baseUrl/);
    expect(() => loadProfiles({ profiles: [{ ...gw, model: 'bad model!' }] })).toThrow(/model/);
    expect(() => loadProfiles({ profiles: [{ ...gw, models: { deploy: 'x' } }] })).toThrow(/models/);
    expect(loadProfiles({ profiles: [{ ...gw, baseUrl: 'https://gw.example.com' }] })).toHaveLength(1); // https to a remote host is fine
  });

  it('claude_gateway_env_uses_auth_token_and_base_url_never_the_api_key_variable', () => {
    const env = childEnv(loadProfiles({ profiles: [gw] })[0]!, { Path: 'C:\bin', OMNIROUTE_API_KEY: 'sk-omni', ANTHROPIC_API_KEY: 'leak', OPENAI_API_KEY: 'leak2' });
    expect(env).toEqual({ Path: 'C:\bin', ANTHROPIC_BASE_URL: 'http://localhost:20128', ANTHROPIC_AUTH_TOKEN: 'sk-omni' });
  });

  it('codex_gateway_env_carries_only_the_gateway_key_under_a_fixed_name', () => {
    const p = loadProfiles({ profiles: [{ ...gw, id: 'omni-codex', kind: 'codex', baseUrl: 'http://localhost:20128/v1' }] })[0]!;
    expect(childEnv(p, { Path: 'x', OMNIROUTE_API_KEY: 'sk-omni', OPENAI_API_KEY: 'leak' })).toEqual({ Path: 'x', AICO_GATEWAY_KEY: 'sk-omni' });
  });
});

describe('gateway preflight', () => {
  const p = loadProfiles({ profiles: [gw] })[0]!;
  const never: ExecFn = async () => { throw new Error('must not run'); };
  const reply = (status: number, seen: { url?: string; auth?: string } = {}) => (async (url: string | URL | Request, init?: RequestInit) => {
    seen.url = String(url);
    seen.auth = (init?.headers as Record<string, string>)?.Authorization;
    return new Response('{}', { status });
  }) as unknown as typeof fetch;

  it('ok_when_the_gateway_answers_models_with_the_key_and_the_key_is_not_leaked', async () => {
    const seen: { url?: string; auth?: string } = {};
    const r = await preflight(p, never, { now, baseEnv: { OMNIROUTE_API_KEY: 'sk-omni' }, fetch: reply(200, seen) });
    expect(r).toEqual({ ok: true });
    expect(seen).toEqual({ url: 'http://localhost:20128/v1/models', auth: 'Bearer sk-omni' });
  });

  it('refuses_when_the_key_is_rejected_the_gateway_is_down_or_the_variable_is_missing', async () => {
    const rejected = await preflight(p, never, { now, baseEnv: { OMNIROUTE_API_KEY: 'sk-omni' }, fetch: reply(401) });
    expect(rejected).toMatchObject({ ok: false });
    expect(rejected.reason).toMatch(/rejected|401/i);
    expect(JSON.stringify(rejected)).not.toContain('sk-omni');
    const down = await preflight(p, never, { now, baseEnv: { OMNIROUTE_API_KEY: 'sk-omni' }, fetch: (async () => { throw new Error('ECONNREFUSED'); }) as unknown as typeof fetch });
    expect(down.ok).toBe(false);
    expect(down.reason).toMatch(/reach|unreachable|ECONNREFUSED/i);
    expect((await preflight(p, never, { now, baseEnv: {}, fetch: reply(200) })).ok).toBe(false);
    expect((await preflight(p, never, { now, baseEnv: { OMNIROUTE_API_KEY: 'k' }, fetch: reply(500) })).ok).toBe(false);
  });

  it('a_trailing_v1_in_the_base_url_does_not_double', async () => {
    const seen: { url?: string } = {};
    const p2 = loadProfiles({ profiles: [{ ...gw, baseUrl: 'http://localhost:20128/v1' }] })[0]!;
    await preflight(p2, never, { now, baseEnv: { OMNIROUTE_API_KEY: 'k' }, fetch: reply(200, seen) });
    expect(seen.url).toBe('http://localhost:20128/v1/models');
  });
});

describe('committed example', () => {
  it('config_profiles_example_json_loads_and_ships_gateways_disabled_and_fallback_only', () => {
    const file = new URL('../../../config/profiles.example.json', import.meta.url);
    const ps = loadProfiles(JSON.parse(readFileSync(file, 'utf8')));
    expect(ps.map((p) => p.id)).toEqual(['claude-aico', 'codex-aico', 'omniroute-claude', 'omniroute-codex']);
    for (const p of ps.filter((x) => x.baseUrl)) expect(p).toMatchObject({ enabled: false, fallbackOnly: true });
  });
});

describe('chat class in profiles', () => {
  it('a_profile_may_allow_chat_and_route_it_to_its_own_model', () => {
    const p = loadProfiles({ profiles: [{ ...gw, allowedTaskClasses: ['chat', 'coding'], models: { chat: 'auto/fast', coding: 'auto/coding' } }] })[0]!;
    expect(p.allowedTaskClasses).toEqual(['chat', 'coding']);
    expect(modelFor(p, 'chat')).toBe('auto/fast');
    expect(() => loadProfiles({ profiles: [{ ...gw, allowedTaskClasses: ['chat', 'deploy'] }] })).toThrow(/allowedTaskClasses/);
  });
});

describe('preflight gateway errors', () => {
  it('never puts the API key in the reason, even when the fetch error message contains it', async () => {
    const key = 'sk-test-KEY-with-newline-or-odd-chars-123456';
    const gw = loadProfiles({ profiles: [{ id: 'gw', name: 'gw', kind: 'claude-code', authMode: 'api_key', apiKeyEnv: 'GW_KEY', baseUrl: 'http://localhost:20128', allowedTaskClasses: ['chat'] }] })[0]!;
    const throwing = (async () => { throw new TypeError(`Headers.append: "Bearer ${key}" is an invalid header value.`); }) as unknown as typeof fetch;
    const r = await preflight(gw, async () => ({ code: 0, stdout: '' }), { baseEnv: { GW_KEY: key, Path: 'C:\\bin' }, fetch: throwing });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/Cannot reach the gateway/);
    expect(JSON.stringify(r)).not.toContain(key);
    expect(JSON.stringify(r)).not.toContain('KEY-with');
  });
});