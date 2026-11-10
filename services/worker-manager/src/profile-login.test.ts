import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { loadProfiles } from '@aico/execution-engine';
import { LoginError, LoginManager, type SpawnFn } from './profile-login.js';

const [claude, codex, gateway] = loadProfiles({
  profiles: [
    { id: 'c1', name: 'x; rm -rf / && echo', kind: 'claude-code', authMode: 'subscription', configDir: 'E:\claude-dir', allowedTaskClasses: ['chat'] },
    { id: 'x1', name: 'codex', kind: 'codex', authMode: 'subscription', configDir: 'E:\codex-dir', allowedTaskClasses: ['chat'] },
    { id: 'g1', name: 'gw', kind: 'claude-code', authMode: 'api_key', apiKeyEnv: 'GW_KEY', baseUrl: 'http://localhost:20128', allowedTaskClasses: ['chat'] },
  ],
}) as [ReturnType<typeof loadProfiles>[0], ReturnType<typeof loadProfiles>[0], ReturnType<typeof loadProfiles>[0]];

class FakeChild extends EventEmitter {
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  killed = false;
  kill() { this.killed = true; this.emit('exit', null); return true; }
}
const rig = (maxMs = 600_000) => {
  const calls: { cmd: string; args: string[]; env: Record<string, string> }[] = [];
  const children: FakeChild[] = [];
  const spawn: SpawnFn = (cmd, args, opts) => { calls.push({ cmd, args, env: opts.env }); const c = new FakeChild(); children.push(c); return c; };
  return { calls, children, mgr: new LoginManager(spawn, { maxMs, claudeExecutable: 'claude' }) };
};
const base = { Path: 'C:\bin', ANTHROPIC_API_KEY: 'sk-should-not-leak', GW_KEY: 'gw-secret' };

describe('LoginManager', () => {
  it('refuses an api_key profile', () => {
    const r = rig();
    try { r.mgr.start(gateway, base); throw new Error('should have thrown'); } catch (e) {
      expect(e).toBeInstanceOf(LoginError);
      expect(e).toMatchObject({ reason: 'not_subscription', httpStatus: 422 });
    }
    expect(r.calls).toHaveLength(0);
  });

  it('starts the fixed vendor command with only the profile environment', () => {
    const r = rig();
    expect(r.mgr.start(claude, base)).toEqual({ started: true });
    expect(r.calls[0]).toMatchObject({ cmd: 'claude', args: ['auth', 'login'] });
    expect(r.calls[0]!.env.CLAUDE_CONFIG_DIR).toBe('E:\claude-dir');
    expect(JSON.stringify(r.calls[0]!.env)).not.toContain('sk-should-not-leak');
    expect(JSON.stringify(r.calls[0]!.env)).not.toContain('gw-secret');
    r.mgr.start(codex, base);
    expect(r.calls[1]).toMatchObject({ cmd: 'codex', args: ['login'] });
    expect(r.calls[1]!.env.CODEX_HOME).toBe('E:\codex-dir');
  });

  it('never builds the command line from anything but the fixed arguments (a hostile profile name changes nothing)', () => {
    const r = rig();
    r.mgr.start(claude, base);
    expect(r.calls[0]!.args).toEqual(['auth', 'login']);
  });

  it('refuses a second login for the same profile while one runs, and allows it after the process ends', () => {
    const r = rig();
    r.mgr.start(claude, base);
    try { r.mgr.start(claude, base); throw new Error('should have thrown'); } catch (e) { expect(e).toMatchObject({ reason: 'already_running', httpStatus: 409 }); }
    r.children[0]!.emit('exit', 0);
    expect(r.mgr.status('c1')).toMatchObject({ running: false, exitCode: 0 });
    expect(() => r.mgr.start(claude, base)).not.toThrow();
  });

  it('keeps at most 4 KB of output and reports the first https URL only', () => {
    const r = rig();
    r.mgr.start(claude, base);
    r.children[0]!.stdout.emit('data', Buffer.from('Opening browser...\nIf it does not open, visit https://claude.ai/oauth/authorize?code=abc&state=xyz now\n' + 'z'.repeat(10_000)));
    const s = r.mgr.status('c1');
    expect(s.url).toBe('https://claude.ai/oauth/authorize?code=abc&state=xyz');
    expect(Object.keys(s).sort()).toEqual(['exitCode', 'running', 'startedAt', 'url']); // raw output is never exposed
    r.children[0]!.stdout.emit('data', Buffer.from('later https://example.com/other'));
    expect(r.mgr.status('c1').url).toBe('https://claude.ai/oauth/authorize?code=abc&state=xyz');
  });

  it('kills a login that takes too long', async () => {
    const r = rig(30);
    r.mgr.start(claude, base);
    await new Promise((res) => setTimeout(res, 90));
    expect(r.children[0]!.killed).toBe(true);
    expect(r.mgr.status('c1').running).toBe(false);
  });

  it('stopAll kills every running login', () => {
    const r = rig();
    r.mgr.start(claude, base);
    r.mgr.start(codex, base);
    r.mgr.stopAll();
    expect(r.children.every((c) => c.killed)).toBe(true);
  });

  it('a CLI that cannot be started shows as finished with exit code 127', () => {
    const r = rig();
    r.mgr.start(claude, base);
    r.children[0]!.emit('error', Object.assign(new Error('spawn claude ENOENT'), { code: 'ENOENT' }));
    expect(r.mgr.status('c1')).toMatchObject({ running: false, exitCode: 127 });
  });

  it('an unknown profile has an empty status', () => {
    expect(rig().mgr.status('none')).toEqual({ running: false, startedAt: null, url: null, exitCode: null });
  });
});
