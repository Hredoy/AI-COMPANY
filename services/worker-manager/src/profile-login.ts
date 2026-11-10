import { spawn as nodeSpawn, spawnSync } from 'node:child_process';
import { childEnv, type Profile } from '@aico/execution-engine';

/** A refused or failed sign-in request, with a stable reason and the HTTP status to report. */
export class LoginError extends Error {
  constructor(message: string, public readonly reason: 'not_subscription' | 'already_running', public readonly httpStatus: number) {
    super(message);
  }
}

export interface ChildLike {
  pid?: number | undefined;
  stdout: { on(event: 'data', cb: (chunk: Buffer) => void): unknown } | null;
  stderr: { on(event: 'data', cb: (chunk: Buffer) => void): unknown } | null;
  on(event: 'exit', cb: (code: number | null) => void): unknown;
  on(event: 'error', cb: (err: Error) => void): unknown;
  kill(): unknown;
}
export type SpawnFn = (cmd: string, args: string[], opts: { env: Record<string, string>; windowsHide: boolean; shell: boolean }) => ChildLike;

export interface LoginStatus { running: boolean; startedAt: number | null; url: string | null; exitCode: number | null }

const MAX_OUTPUT = 4096;
// Terminal colour (CSI) and hyperlink (OSC) escapes the CLI may print around a URL.
const OSC = /\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g;
const CSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;
const STOP = '\\s"\'<>\\u0000-\\u001f\\u007f';
const URL_DONE = new RegExp(`https://[^${STOP}]+(?=[${STOP}])`);
const URL_ANY = new RegExp(`https://[^${STOP}]+`);

interface Run { startedAt: number; running: boolean; exitCode: number | null; url: string | null; buf: string; child: ChildLike; timer: NodeJS.Timeout }

const defaultSpawn: SpawnFn = (cmd, args, o) => nodeSpawn(cmd, args, { ...o, stdio: ['ignore', 'pipe', 'pipe'] }) as unknown as ChildLike;

/** Kills the child and, on Windows, everything it started (the CLI usually runs behind a shim). */
const defaultKillTree = (child: ChildLike): void => {
  if (process.platform === 'win32' && child.pid) spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
  else child.kill();
};

/**
 * Starts the vendor's OWN login flow (which opens the user's browser) for a subscription profile, using only the
 * profile's own config directory. The command and its arguments are fixed here and never come from a request; only
 * a complete https login URL found in the first 4 KB of output is kept, never the output itself. At most one login
 * per profile, and every login (with its whole process tree) is killed after `maxMs` (default 10 minutes).
 */
export class LoginManager {
  private runs = new Map<string, Run>();
  private maxMs: number;
  private claudeExecutable: string;
  private platform: NodeJS.Platform;
  private killTree: (child: ChildLike) => void;

  constructor(
    private spawnFn: SpawnFn = defaultSpawn,
    opts: { maxMs?: number; claudeExecutable?: string; platform?: NodeJS.Platform; killTree?: (child: never) => void } = {},
  ) {
    this.maxMs = opts.maxMs ?? 10 * 60_000;
    this.claudeExecutable = opts.claudeExecutable ?? 'claude';
    this.platform = opts.platform ?? process.platform;
    this.killTree = (opts.killTree as ((c: ChildLike) => void) | undefined) ?? defaultKillTree;
  }

  start(profile: Profile, baseEnv: Record<string, string | undefined>): { started: true } {
    if (profile.authMode !== 'subscription') throw new LoginError('Signing in is only for subscription profiles; API-key profiles use an environment variable.', 'not_subscription', 422);
    if (this.runs.get(profile.id)?.running) throw new LoginError('A sign-in for this profile is already running.', 'already_running', 409);

    // npm installs the CLIs as .cmd shims on Windows, which only a shell can start. The arguments are constants.
    const windows = this.platform === 'win32';
    const exe = profile.kind === 'codex' ? 'codex' : this.claudeExecutable;
    const cmd = windows && /\s/.test(exe) ? `"${exe}"` : exe;
    const args = profile.kind === 'codex' ? ['login'] : ['auth', 'login'];
    const child = this.spawnFn(cmd, args, { env: childEnv(profile, baseEnv), windowsHide: true, shell: windows });

    const run: Run = { startedAt: Date.now(), running: true, exitCode: null, url: null, buf: '', child, timer: setTimeout(() => this.kill(child), this.maxMs) };
    run.timer.unref?.();
    this.runs.set(profile.id, run);

    const scan = (final: boolean) => {
      if (run.url) return;
      const m = (final ? URL_ANY : URL_DONE).exec(run.buf);
      if (m) run.url = m[0];
    };
    const finish = (code: number) => { if (run.running) { run.running = false; run.exitCode = code; clearTimeout(run.timer); scan(true); } };
    const onData = (chunk: Buffer) => {
      if (run.url || run.buf.length >= MAX_OUTPUT) return;
      const text = chunk.toString('utf8').replace(OSC, '').replace(CSI, '');
      run.buf = (run.buf + text).slice(0, MAX_OUTPUT);
      scan(false);
    };
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    child.on('exit', (code) => finish(code ?? -1)); // killed by a signal or the timeout: never "success"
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
      if (r.running) { this.kill(r.child); r.running = false; }
    }
  }

  private kill(child: ChildLike): void {
    try { this.killTree(child); } catch { /* already gone */ }
  }
}