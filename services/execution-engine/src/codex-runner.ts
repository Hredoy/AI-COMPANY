import { execFile, spawn as nodeSpawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { childEnv, GATEWAY_KEY_VAR, type Profile } from './profiles.js';

const GATEWAY_PROVIDER = 'aico_gateway';
import type { FinishReason, Runner, RunnerEvent, RunnerSpec } from './runner.js';

export type SpawnFn = (cmd: string, args: string[], opts: { cwd: string; env: Record<string, string>; windowsHide?: boolean; shell?: boolean }) => ChildLike;

export interface ChildLike {
  pid?: number | undefined;
  stdout: NodeJS.ReadableStream;
  stderr: NodeJS.ReadableStream;
  stdin: NodeJS.WritableStream;
  on(event: 'close', cb: (code: number | null) => void): unknown;
  on(event: 'error', cb: (e: Error) => void): unknown;
}

const AUTH_RE = /not logged in|log ?in|authenticat|unauthori[sz]ed|credential|\b401\b/i;
const DANGEROUS = /danger|full-auto|yolo|bypass|sandbox|(^|\s)-s(\s|=|$)/i;

function failed(reason: FinishReason): RunnerEvent {
  return { kind: 'finished', outcome: 'failed', reason };
}

function defaultKillTree(pid: number): void {
  if (process.platform === 'win32') execFile('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }, () => {});
  else {
    try { process.kill(-pid, 'SIGKILL'); } catch { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
  }
}

/**
 * Runs a task with the OpenAI Codex CLI (`codex exec --json`) under a Codex profile. The sandbox is always
 * `workspace-write`; the prompt is sent on stdin; the child env is the profile's scrubbed env with CODEX_HOME.
 * The JSON event names (thread.started, item.completed, turn.completed, turn.failed, error) follow the Codex
 * exec docs and are verified only by the live run (AICO_LIVE_AGENT_TEST=1).
 */
export class CodexRunner implements Runner {
  private spawn: SpawnFn;
  private killTree: (pid: number) => void;
  private baseEnv: Record<string, string | undefined>;
  private profile: Profile;
  private extraArgs: string[];
  private bin: string;

  constructor(o: { profile: Profile; spawn?: SpawnFn; killTree?: (pid: number) => void; baseEnv?: Record<string, string | undefined>; extraArgs?: string[]; bin?: string }) {
    if (o.profile.kind !== 'codex') throw new Error('CodexRunner needs a codex profile');
    for (const a of o.extraArgs ?? []) {
      if (DANGEROUS.test(a)) throw new Error(`Codex argument not allowed (dangerous or sandbox override): ${a}`);
    }
    this.profile = o.profile;
    this.spawn = o.spawn ?? ((cmd, args, opts) => nodeSpawn(cmd, args, { ...opts, stdio: ['pipe', 'pipe', 'pipe'] }) as unknown as ChildLike);
    this.killTree = o.killTree ?? defaultKillTree;
    this.baseEnv = o.baseEnv ?? process.env;
    this.extraArgs = o.extraArgs ?? [];
    this.bin = o.bin ?? 'codex';
  }

  /** Custom provider pointing Codex at an API gateway (e.g. OmniRoute). The key travels only in the child env, never argv. */
  private gatewayArgs(): string[] {
    const base = this.profile.baseUrl;
    if (!base) return [];
    const url = /\/v1$/.test(base) ? base : `${base}/v1`;
    const p = `model_providers.${GATEWAY_PROVIDER}`;
    return [
      '-c', `model_provider="${GATEWAY_PROVIDER}"`,
      '-c', `${p}.name="Gateway"`,
      '-c', `${p}.base_url="${url}"`,
      '-c', `${p}.env_key="${GATEWAY_KEY_VAR}"`,
      '-c', `${p}.requires_openai_auth=false`,
    ];
  }

  async *run(spec: RunnerSpec, signal: AbortSignal): AsyncIterable<RunnerEvent> {
    const args = ['exec', '--json', '-C', spec.worktree, '-s', 'workspace-write', ...this.gatewayArgs(), ...(spec.model ? ['-m', spec.model] : []), ...this.extraArgs, '-'];
    let child: ChildLike;
    try {
      child = this.spawn(this.bin, args, { cwd: spec.worktree, env: childEnv(this.profile, this.baseEnv), windowsHide: true });
    } catch {
      yield failed('startup');
      return;
    }

    let spawnError = false;
    const closed = new Promise<number | null>((resolve) => {
      child.on('close', (c) => resolve(c));
      child.on('error', () => { spawnError = true; resolve(null); });
    });
    let stderr = '';
    child.stderr.on('data', (d) => { if (stderr.length < 4000) stderr += String(d); });
    child.stdin.on('error', () => {});
    child.stdin.end(spec.systemPrompt ? `${spec.systemPrompt}

---

${spec.prompt}` : spec.prompt);

    let aborted = false;
    const onAbort = () => { aborted = true; if (child.pid) this.killTree(child.pid); };
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });

    let completed = false;
    let errText = '';
    try {
      for await (const line of createInterface({ input: child.stdout as NodeJS.ReadableStream })) {
        let obj: any;
        try { obj = JSON.parse(line); } catch { continue; }
        switch (obj?.type) {
          case 'thread.started':
            if (typeof obj.thread_id === 'string') yield { kind: 'started', sdkSessionId: obj.thread_id };
            break;
          case 'item.completed': {
            const it = obj.item ?? {};
            if (it.type === 'agent_message' && typeof it.text === 'string' && it.text.trim()) yield { kind: 'progress', text: it.text.trim() };
            else if (it.type === 'command_execution' && typeof it.command === 'string') yield { kind: 'progress', text: `Ran: ${it.command}` };
            break;
          }
          case 'turn.completed':
            completed = true;
            break;
          case 'turn.failed':
          case 'error':
            errText += ` ${String(obj.error?.message ?? obj.message ?? '')}`;
            break;
        }
      }
      const code = await closed;
      if (aborted) yield failed('aborted');
      else if (spawnError) yield failed('startup');
      else if (code === 0 && completed) yield { kind: 'finished', outcome: 'success' };
      else yield failed(AUTH_RE.test(`${stderr} ${errText}`) ? 'auth' : 'execution_error');
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  }
}
