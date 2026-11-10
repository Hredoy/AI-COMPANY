import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  AgentSdkRunner, CodexRunner, FakeRunner, GitWorktrees, loadProfiles, preflight,
  type ExecFn, type Profile, type Runner,
} from '@aico/execution-engine';
import { ApiClient } from './api.js';
import { loadConfig, loadRootEnv } from './config.js';
import { Controller } from './controller.js';
import { Dispatcher } from './dispatch.js';
import { runSession } from './lifecycle.js';
import { JobQueue } from './queue.js';
import { Scheduler, type SchedJob } from './scheduler.js';
import { createControlServer } from './server.js';
import { recoverInterrupted } from './startup.js';
import { copyAttachments } from './attachments.js';
import { LoginManager } from './profile-login.js';
import { ProfileTester } from './profile-test.js';
import { runTurn, type TurnRequest } from './turns.js';

const log = (msg: string, extra: Record<string, unknown> = {}) => console.log(JSON.stringify({ t: new Date().toISOString(), msg, ...extra }));

loadRootEnv();
const cfg = loadConfig(process.env);
const root = path.resolve(fileURLToPath(new URL('../../../', import.meta.url)));
const profilesFile = path.resolve(root, cfg.profilesPath);

// AICO_FAKE_RUNNER=1 runs scripted sessions with no model, for the offline live scenario only.
const fake = process.env.AICO_FAKE_RUNNER === '1';
const fakeMs = Number(process.env.AICO_FAKE_RUNNER_MS ?? 4000);

let profiles: Profile[] = [];
if (fake) {
  profiles = loadProfiles({ profiles: [{ id: 'fake', name: 'Fake runner (no model)', kind: 'claude-code', authMode: 'subscription', configDir: 'none', maxConcurrent: 4, allowedTaskClasses: ['coding', 'qa', 'chat'] }] });
  log('FAKE RUNNER ENABLED: no model will be called');
} else if (existsSync(profilesFile)) {
  profiles = loadProfiles(JSON.parse(readFileSync(profilesFile, 'utf8')));
} else {
  log('no profiles file; jobs will wait until one exists', { expected: profilesFile });
}

const execFor = (p: Profile): ExecFn => (args, env) =>
  new Promise((resolve) => {
    const bin = p.kind === 'codex' ? 'codex' : (cfg.claudeExecutable ?? 'claude');
    // npm installs the CLIs as .cmd shims on Windows, which only a shell can start; the arguments are constants.
    const win = process.platform === 'win32';
    execFile(win && /\s/.test(bin) ? `\"${bin}\"` : bin, args, { env, windowsHide: true, timeout: 20_000, shell: win }, (err, stdout) => {
      const code = err ? (typeof (err as NodeJS.ErrnoException).code === 'number' ? ((err as unknown as { code: number }).code) : 1) : 0;
      if (err && (err as NodeJS.ErrnoException).code === 'ENOENT') return resolve({ code: 127, stdout: '' });
      resolve({ code, stdout: String(stdout ?? '') });
    });
  });

const api = new ApiClient({ baseUrl: cfg.apiUrl, key: cfg.internalKey });
const queue = new JobQueue({ connection: cfg.redis, prefix: cfg.queuePrefix });
const git = new GitWorktrees();
const scheduler = new Scheduler<SchedJob>({
  profiles, limits: cfg.limits,
  preflight: fake ? async () => ({ ok: true }) : (p) => preflight(p, execFor(p), { baseEnv: process.env }),
});
const dispatcher = new Dispatcher(scheduler);
const shutdown = new AbortController();
const activeSessions = new Set<string>();

const runnerFor = (p: Profile): Runner => {
  if (fake) {
    return new FakeRunner([
      { kind: 'started', sdkSessionId: `fake-${Date.now()}` }, { kind: 'progress', text: 'Fake runner: working' },
      { delayMs: fakeMs }, { kind: 'progress', text: 'Fake runner: finishing' }, { kind: 'cost', cents: 1 }, { kind: 'finished', outcome: 'success' },
    ]);
  }
  return p.kind === 'codex' ? new CodexRunner({ profile: p }) : new AgentSdkRunner();
};

const worker = queue.createWorker(async (bj) => {
  const job = bj.data;
  const profile = await dispatcher.acquire(job);
  try {
    const outcome = await runSession(job, {
      api, git, runner: runnerFor(profile), profile, heartbeatMs: cfg.heartbeatMs, logFlushMs: cfg.logFlushMs, signal: shutdown.signal,
      copyAttachments: (files, worktree) => copyAttachments(files, worktree, cfg.attachmentsRoot),
      ...(cfg.claudeExecutable ? { claudeExecutable: cfg.claudeExecutable } : {}),
      onSessionId: (id) => activeSessions.add(id),
      onRateLimited: (id, sec) => { scheduler.cooldown(id, Date.now() + (sec ?? 300) * 1000); log('profile cooling down', { profile: id, seconds: sec ?? 300 }); },
    });
    log('session ended', { job: job.id, ...outcome });
    if (outcome.status === 'refused' && (outcome.httpStatus === 0 || outcome.httpStatus >= 500)) throw new Error(`API unavailable: ${outcome.message}`); // BullMQ retries
    return outcome;
  } finally {
    dispatcher.release(job.id);
  }
}, 50);
worker.on('failed', (j, e) => log('job failed', { job: j?.id, error: e.message }));

// Chat/meeting turns go through the same profiles and limits. The demo runner answers with text that says so,
// and the worker marks such answers simulated so the API never stores them as model output.
const turnRunnerFor = (p: Profile): Runner => fake
  ? new FakeRunner([{ kind: 'started', sdkSessionId: 'fake-turn' }, { kind: 'progress', text: '[Simulated by the worker demo runner] No model was called for this answer.' }, { kind: 'finished', outcome: 'success' }])
  : runnerFor(p);
const turn = (r: TurnRequest) => runTurn(r, {
  dispatcher, runnerFor: turnRunnerFor, baseEnv: process.env, isSimulated: () => fake,
  onRateLimited: (id, sec) => { scheduler.cooldown(id, Date.now() + (sec ?? 300) * 1000); log('profile cooling down', { profile: id, seconds: sec ?? 300 }); },
});
// Live test of one specific profile for the LLMs screen: one at a time, refused while the profile is cooling down.
const tester = new ProfileTester({
  runnerFor: turnRunnerFor, baseEnv: process.env, isSimulated: () => fake,
  onRateLimited: (id, sec) => { scheduler.cooldown(id, Date.now() + (sec ?? 300) * 1000); log('profile cooling down', { profile: id, seconds: sec ?? 300 }); },
  cooling: (id) => scheduler.profileStatus().find((s) => s.id === id)?.coolingUntil ?? null,
});
const login = new LoginManager(undefined, cfg.claudeExecutable ? { claudeExecutable: cfg.claudeExecutable } : {});
const controller = new Controller({ profiles, tester, ...(fake ? {} : { login }), env: process.env, preflight: fake ? async () => ({ ok: true }) : (p) => preflight(p, execFor(p), { baseEnv: process.env }), api, queue, dispatcher, turn, config: { worktreesRoot: cfg.worktreesRoot, limits: cfg.limits } });
const server = createControlServer({ controller, key: cfg.internalKey });

const sweep = async () => {
  try {
    const r = await recoverInterrupted({ api, queue, git, worktreeExists: existsSync, maxAttempts: cfg.maxRecoveryAttempts, activeSessionIds: activeSessions });
    if (Object.values(r).some((n) => n > 0)) log('recovery sweep', { ...r });
    const stale = await api.expireStaleMeetings();
    if (stale.expired.length) log('stale meetings cancelled', { meetings: stale.expired });
  } catch (e) {
    log('recovery sweep failed', { error: (e as Error).message });
  }
};

server.listen(cfg.port, cfg.host, async () => {
  log('worker-manager listening', { host: cfg.host, port: cfg.port, profiles: profiles.map((p) => p.id) });
  await sweep(); // startup recovery
});
const timers = [setInterval(() => void sweep(), 60_000), setInterval(() => void dispatcher.pump(), 5_000)];

let closing = false;
const close = async (sig: string) => {
  if (closing) return;
  closing = true;
  log('shutting down', { signal: sig });
  login.stopAll();
  shutdown.abort(); // running sessions become "interrupted" and keep their worktrees
  timers.forEach(clearInterval);
  server.close();
  await worker.close().catch(() => {});
  await queue.close().catch(() => {});
  process.exit(0);
};
process.on('exit', () => login.stopAll()); // a crash must not leave a vendor login running
process.on('SIGINT', () => void close('SIGINT'));
process.on('SIGTERM', () => void close('SIGTERM'));
