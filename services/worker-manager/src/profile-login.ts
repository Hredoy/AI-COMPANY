import { spawn as nodeSpawn } from 'node:child_process';
import { childEnv, type Profile } from '@aico/execution-engine';

/** A refused or failed sign-in request, with a stable reason and the HTTP status to report. */
export class LoginError extends Error {
  constructor(message: string, public readonly reason: 'not_subscription' | 'already_running', public readonly httpStatus: number) {
    super(message);
  }
}

export interface ChildLike {
  stdout: { on(event: 'data', cb: (chunk: Buffer) => void): unknown } | null;
  stderr: { on(event: 'data', cb: (chunk: Buffer) => void): unknown } | null;
  on(event: 'exit', cb: (code: number | null) => void): unknown;
  on(event: 'error', cb: (err: Error) => void): unknown;
  kill(): unknown;
}
export type SpawnFn = (cmd: string, args: string[], opts: { env: Record<string, string>; windowsHide: boolean }) => ChildLike;

export interface LoginStatus { running: boolean; startedAt: number | null; url: string | null; exitCode: number | null }

const MAX_OUTPUT = 4096;
const URL_RE = /https:\/\/[^\s"'<>]+/;

interface Run { startedAt: number; running: boolean; exitCode: number | null; url: string | null; seen: number; child: ChildLike; timer: NodeJS.Timeout }

/**
 * Starts the vendor's OWN login flow (which opens the user's browser) for a subscription profile, using only the
 * profile's own config directory. The command and its arguments are fixed here and never come from a request; only
 * a login URL found in the first 4 KB of output is kept, never the output itself. At most one login per profile,
 * and every login is killed after `maxMs` (default 10 minutes).
 */
export class LoginManager {
  private runs = new Map<string, Run>();
  private maxMs: number;
  private claudeExecutable: string;

  constructor(private spawnFn: SpawnFn = nodeSpawn as unknown as SpawnFn, opts: { maxMs?: number; claudeExecutable?: string } = {}) {
    this.maxMs = opts.maxMs ?? 10 * 60_000;
    this.claudeExecutable = opts.claudeExecutable ?? 'claude';
  }

  start(profile: Profile, baseEnv: Record<string, string | undefined>): { started: true } {
    if (profile.authMode !== 'subscription') throw new LoginError('Signing in is only for subscription profiles; API-key profiles use an environment variable.', 'not_subscription', 422);
    if (this.runs.get(profile.id)?.running) throw new LoginError('A sign-in for this profile is already running.', 'already_running', 409);

    const cmd = profile.kind === 'codex' ? 'codex' : this.claudeExecutable;
    const args = profile.kind === 'codex' ? ['login'] : ['auth', 'login'];
    const child = this.spawnFn(cmd, args, { env: childEnv(profile, baseEnv), windowsHide: false });

    const run: Run = { startedAt: Date.now(), running: true, exitCode: null, url: null, seen: 0, child, timer: setTimeout(() => { try { child.kill(); } catch { /* already gone */ } }, this.maxMs) };
    run.timer.unref?.();
    this.runs.set(profile.id, run);

    const finish = (code: number) => { if (run.running) { run.running = false; run.exitCode = code; clearTimeout(run.timer); } };
    const onData = (chunk: Buffer) => {
      if (run.url || run.seen >= MAX_OUTPUT) return;
      const text = chunk.toString('utf8').slice(0, MAX_OUTPUT - run.seen);
      run.seen += text.length;
      const m = URL_RE.exec(text);
      if (m) run.url = m[0];
    };
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    child.on('exit', (code) => finish(code ?? 0));
    child.on('error', (err) => finish((err as NodeJS.ErrnoException).code === 'ENOENT' ? 127 : 1));
    return { started: true };
  }

  status(profileId: string): LoginStatus {
    const r = this.runs.get(profileId);
    return r ? { running: r.running, startedAt: r.startedAt, url: r.url, exitCode: r.exitCode } : { running: false, startedAt: null, url: null, exitCode: null };
  }

  stopAll(): void {
    for (const r of this.runs.values()) {
      clearTimeout(r.timer);
      if (r.running) { try { r.child.kill(); } catch { /* already gone */ } r.running = false; }
    }
  }
}
