import { describe, expect, it } from 'vitest';
import { loadProfiles, type PreflightResult } from '@aico/execution-engine';
import { Controller, type ControllerDeps } from './controller.js';
import { describeProfile } from './profile-catalog.js';

const sub = { id: 'claude-aico', name: 'Claude Code', kind: 'claude-code', authMode: 'subscription', configDir: 'E:\profiles\claude-aico', allowedTaskClasses: ['coding', 'qa', 'chat'] };
const gw = { id: 'omni', name: 'OmniRoute', kind: 'claude-code', authMode: 'api_key', apiKeyEnv: 'OMNIROUTE_API_KEY', baseUrl: 'http://localhost:20128', model: 'auto/coding', models: { coding: 'auto/coding', qa: 'auto/fast' }, fallbackOnly: true, enabled: false, allowedTaskClasses: ['coding', 'chat'] };
const [pSub, pGw] = loadProfiles({ profiles: [sub, gw] }) as [ReturnType<typeof loadProfiles>[0], ReturnType<typeof loadProfiles>[0]];
const live = { active: 0, coolingUntil: null };
const NOW = Date.parse('2026-11-10T10:00:00Z');
const ok: PreflightResult = { ok: true, plan: 'max', loginExpiresAt: '2026-11-12T10:00:00Z' };

describe('describeProfile', () => {
  it('reports connected with no fix steps when preflight is ok', () => {
    const v = describeProfile(pSub, ok, live, {}, NOW);
    expect(v).toMatchObject({ id: 'claude-aico', status: 'connected', ok: true, reason: null, fix: [], plan: 'max', loginExpiresAt: '2026-11-12T10:00:00Z', canSignIn: false, apiKeyEnv: null, apiKeyPresent: null });
    expect(v.checkedAt).toBe('2026-11-10T10:00:00.000Z');
  });

  it('a subscription profile that is not logged in gets steps naming its config directory and can sign in', () => {
    const v = describeProfile(pSub, { ok: false, reason: 'Not logged in: run "claude auth login".' }, live, {}, NOW);
    expect(v.status).toBe('problem');
    expect(v.canSignIn).toBe(true);
    expect(v.fix.join(' ')).toContain('E:\profiles\claude-aico');
    expect(v.fix.join(' ')).toMatch(/Re-check/);
    expect(v.configDir).toBe('E:\profiles\claude-aico');
  });

  it('a missing CLI cannot be fixed by signing in and says to install it', () => {
    const v = describeProfile(pSub, { ok: false, reason: 'The claude CLI is not installed or not on PATH.' }, live, {}, NOW);
    expect(v.canSignIn).toBe(false);
    expect(v.fix.join(' ')).toMatch(/install/i);
  });

  it('an api_key profile reports only whether the variable is present, never its value', () => {
    const secret = 'sk-super-secret-value-123';
    const present = describeProfile(pGw, { ok: true }, live, { OMNIROUTE_API_KEY: secret }, NOW);
    expect(present.apiKeyPresent).toBe(true);
    expect(present.apiKeyEnv).toBe('OMNIROUTE_API_KEY');
    expect(JSON.stringify(present)).not.toContain(secret);
    const missing = describeProfile(pGw, { ok: false, reason: 'Environment variable OMNIROUTE_API_KEY is not set for profile omni' }, live, {}, NOW);
    expect(missing.apiKeyPresent).toBe(false);
    expect(missing.canSignIn).toBe(false);
    expect(missing.fix.join(' ')).toContain('OMNIROUTE_API_KEY');
    expect(JSON.stringify(missing)).not.toContain(secret);
  });

  it('a gateway that is down keeps the reason and points at the gateway address', () => {
    const v = describeProfile(pGw, { ok: false, reason: 'Cannot reach the gateway at http://localhost:20128: fetch failed' }, live, { OMNIROUTE_API_KEY: 'x' }, NOW);
    expect(v.reason).toContain('Cannot reach the gateway');
    expect(v.fix.join(' ')).toContain('http://localhost:20128');
    expect(v.baseUrl).toBe('http://localhost:20128');
    expect(v.models).toEqual({ coding: 'auto/coding', qa: 'auto/fast' });
    expect(v).toMatchObject({ enabled: false, fallbackOnly: true });
  });

  it('shows an expiring login with its time and says to sign in again', () => {
    const v = describeProfile(pSub, { ok: false, loginExpiresAt: '2026-11-10T11:00:00Z', reason: 'Login expires at 2026-11-10T11:00:00Z (less than 2 hours left): log in again.' }, live, {}, NOW);
    expect(v.loginExpiresAt).toBe('2026-11-10T11:00:00Z');
    expect(v.canSignIn).toBe(true);
  });

  it('passes live load through', () => {
    const v = describeProfile(pSub, ok, { active: 2, coolingUntil: NOW + 60_000 }, {}, NOW);
    expect(v).toMatchObject({ active: 2, coolingUntil: NOW + 60_000 });
  });
});

describe('Controller.profiles', () => {
  const mk = (preflight: (p: typeof pSub) => Promise<PreflightResult>) =>
    new Controller({
      profiles: [pSub, pGw], preflight, env: { OMNIROUTE_API_KEY: 'k' }, now: () => NOW,
      dispatcher: { scheduler: { profileStatus: () => [{ id: 'claude-aico', enabled: true, maxConcurrent: 1, active: 1, coolingUntil: null }] } },
    } as unknown as ControllerDeps);

  it('lists every profile, enabled or not, with its own status', async () => {
    const c = mk(async (p) => (p.id === 'claude-aico' ? ok : { ok: false, reason: 'Gateway rejected the API key (HTTP 401).' }));
    const list = await c.profiles(true);
    expect(list.map((v) => v.id)).toEqual(['claude-aico', 'omni']);
    expect(list[0]).toMatchObject({ status: 'connected', active: 1 });
    expect(list[1]).toMatchObject({ status: 'problem', reason: 'Gateway rejected the API key (HTTP 401).' });
  });

  it('one failing preflight does not hide the others', async () => {
    const c = mk(async (p) => { if (p.id === 'omni') throw new Error('boom'); return ok; });
    const list = await c.profiles(true);
    expect(list[0]!.status).toBe('connected');
    expect(list[1]).toMatchObject({ status: 'problem' });
    expect(list[1]!.reason).toMatch(/boom/);
  });
});

describe('Controller.startLogin', () => {
  it('is a 404 when there is no login manager (demo runner mode), never a real vendor login', () => {
    const c = new Controller({ profiles: [pSub], env: {}, dispatcher: { scheduler: { profileStatus: () => [] } } } as unknown as ControllerDeps);
    expect(() => c.startLogin('claude-aico')).toThrow(/Unknown profile/);
  });
});