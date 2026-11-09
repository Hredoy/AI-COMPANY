import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { childEnv, loadProfiles } from './profiles.js';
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
