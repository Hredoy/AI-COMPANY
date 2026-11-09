import { describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { CodexRunner, type SpawnFn } from './codex-runner.js';
import { loadProfiles } from './profiles.js';
import type { RunnerEvent, RunnerSpec } from './runner.js';

const profile = loadProfiles({ profiles: [{ id: 'codex-aico', name: 'Codex', kind: 'codex', authMode: 'subscription', configDir: 'E:\\profiles\\codex', allowedTaskClasses: ['coding'] }] })[0]!;
const spec: RunnerSpec = { prompt: 'fix it', worktree: 'E:\\work\\erp\\wt1', taskClass: 'coding', model: 'gpt-5.5' };
const baseEnv = { Path: 'C:\\bin', SystemRoot: 'C:\\Windows', OPENAI_API_KEY: 'sk-leak', ANTHROPIC_API_KEY: 'sk-leak2', GITHUB_TOKEN: 'g', CODEX_HOME: 'C:\\Users\\x\\.codex' };

class FakeChild extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  stdin = new PassThrough();
  pid = 4242;
  stdinData = '';
  constructor() {
    super();
    this.stdin.on('data', (d) => (this.stdinData += d.toString()));
  }
  finish(code: number, lines: string[] = [], stderr = '') {
    for (const l of lines) this.stdout.write(l + '\n');
    if (stderr) this.stderr.write(stderr);
    this.stdout.end();
    this.stderr.end();
    setImmediate(() => this.emit('close', code));
  }
}

function setup(script: (c: FakeChild) => void) {
  const child = new FakeChild();
  const calls: { cmd: string; args: string[]; opts: any }[] = [];
  const spawn: SpawnFn = (cmd, args, opts) => {
    calls.push({ cmd, args, opts });
    setImmediate(() => script(child));
    return child as any;
  };
  const killTree = vi.fn();
  return { child, calls, spawn, killTree };
}

const collect = async (it: AsyncIterable<RunnerEvent>) => {
  const out: RunnerEvent[] = [];
  for await (const e of it) out.push(e);
  return out;
};
const ok = [
  JSON.stringify({ type: 'thread.started', thread_id: 'th-1' }),
  JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'Done' } }),
  JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } }),
];

describe('CodexRunner', () => {
  it('uses_workspace_write_sandbox_never_danger_flags', async () => {
    const s = setup((c) => c.finish(0, ok));
    await collect(new CodexRunner({ profile, spawn: s.spawn, baseEnv, killTree: s.killTree }).run(spec, new AbortController().signal));
    const { args } = s.calls[0]!;
    expect(args.slice(0, 2)).toEqual(['exec', '--json']);
    expect(args[args.indexOf('-s') + 1]).toBe('workspace-write');
    expect(args[args.indexOf('-m') + 1]).toBe('gpt-5.5');
    expect(args.join(' ')).not.toMatch(/danger|full-auto|yolo/);
    expect(args.at(-1)).toBe('-'); // prompt travels on stdin, never as an argument
  });

  it('passes_worktree_as_working_root', async () => {
    const s = setup((c) => c.finish(0, ok));
    await collect(new CodexRunner({ profile, spawn: s.spawn, baseEnv, killTree: s.killTree }).run(spec, new AbortController().signal));
    const { args, opts } = s.calls[0]!;
    expect(args[args.indexOf('-C') + 1]).toBe(spec.worktree);
    expect(opts.cwd).toBe(spec.worktree);
    expect(opts.shell).toBeFalsy();
    expect(s.child.stdinData).toBe('fix it');
  });

  it('env_is_scrubbed_and_sets_codex_home', async () => {
    const s = setup((c) => c.finish(0, ok));
    await collect(new CodexRunner({ profile, spawn: s.spawn, baseEnv, killTree: s.killTree }).run(spec, new AbortController().signal));
    expect(s.calls[0]!.opts.env).toEqual({ Path: 'C:\\bin', SystemRoot: 'C:\\Windows', CODEX_HOME: 'E:\\profiles\\codex' });
  });

  it('maps_json_lines_to_runner_events', async () => {
    const s = setup((c) => c.finish(0, [...ok.slice(0, 2), 'not json at all', ok[2]!]));
    const ev = await collect(new CodexRunner({ profile, spawn: s.spawn, baseEnv, killTree: s.killTree }).run(spec, new AbortController().signal));
    expect(ev).toEqual([{ kind: 'started', sdkSessionId: 'th-1' }, { kind: 'progress', text: 'Done' }, { kind: 'finished', outcome: 'success' }]);
  });

  it('nonzero_exit_becomes_failed_with_reason', async () => {
    const a = setup((c) => c.finish(1, [], 'error: not logged in, run codex login'));
    const ev = await collect(new CodexRunner({ profile, spawn: a.spawn, baseEnv, killTree: a.killTree }).run(spec, new AbortController().signal));
    expect(ev.at(-1)).toEqual({ kind: 'finished', outcome: 'failed', reason: 'auth' });
    const b = setup((c) => c.finish(2, ok.slice(0, 1), 'boom'));
    expect((await collect(new CodexRunner({ profile, spawn: b.spawn, baseEnv, killTree: b.killTree }).run(spec, new AbortController().signal))).at(-1))
      .toEqual({ kind: 'finished', outcome: 'failed', reason: 'execution_error' });
    const c2 = setup((c) => c.finish(0, ok.slice(0, 2))); // exit 0 but never completed a turn
    expect((await collect(new CodexRunner({ profile, spawn: c2.spawn, baseEnv, killTree: c2.killTree }).run(spec, new AbortController().signal))).at(-1))
      .toEqual({ kind: 'finished', outcome: 'failed', reason: 'execution_error' });
  });

  it('spawn_error_becomes_startup_failure_not_exception', async () => {
    const spawn: SpawnFn = () => { throw new Error('spawn codex ENOENT'); };
    const ev = await collect(new CodexRunner({ profile, spawn, baseEnv }).run(spec, new AbortController().signal));
    expect(ev).toEqual([{ kind: 'finished', outcome: 'failed', reason: 'startup' }]);
  });

  it('abort_kills_process_tree', async () => {
    const s = setup((c) => c.stdout.write(ok[0] + '\n')); // never finishes on its own
    const ac = new AbortController();
    s.killTree.mockImplementation(() => s.child.finish(1));
    const pending = collect(new CodexRunner({ profile, spawn: s.spawn, baseEnv, killTree: s.killTree }).run(spec, ac.signal));
    setTimeout(() => ac.abort(), 30);
    const ev = await pending;
    expect(s.killTree).toHaveBeenCalledWith(4242);
    expect(ev.at(-1)).toEqual({ kind: 'finished', outcome: 'failed', reason: 'aborted' });
  });

  it('refuses_dangerous_flags_even_if_profile_requests_them', () => {
    for (const bad of [['--dangerously-bypass-approvals-and-sandbox'], ['--full-auto'], ['-s', 'danger-full-access'], ['--sandbox=danger-full-access'], ['--yolo'], ['-c', 'sandbox_mode="danger-full-access"']]) {
      expect(() => new CodexRunner({ profile, extraArgs: bad, baseEnv }), bad.join(' ')).toThrow(/not allowed|dangerous/i);
    }
    expect(() => new CodexRunner({ profile, extraArgs: ['--ephemeral'], baseEnv })).not.toThrow();
  });

  it('rejects_non_codex_profiles', () => {
    const other = { ...profile, kind: 'claude-code' as const };
    expect(() => new CodexRunner({ profile: other, baseEnv })).toThrow(/codex/i);
  });
});

describe('CodexRunner via a gateway profile', () => {
  const gwProfile = loadProfiles({ profiles: [{ id: 'omni-codex', name: 'OmniRoute (Codex)', kind: 'codex', authMode: 'api_key', apiKeyEnv: 'OMNIROUTE_API_KEY', baseUrl: 'http://localhost:20128', allowedTaskClasses: ['coding'] }] })[0]!;
  const gwEnv = { Path: 'C:\bin', SystemRoot: 'C:\Windows', OMNIROUTE_API_KEY: 'sk-omni', OPENAI_API_KEY: 'sk-leak' };

  it('points_codex_at_the_gateway_with_a_custom_provider_and_never_puts_the_key_in_argv', async () => {
    const s = setup((c) => c.finish(0, ok));
    await collect(new CodexRunner({ profile: gwProfile, spawn: s.spawn, baseEnv: gwEnv, killTree: s.killTree }).run({ ...spec, model: 'auto/coding' }, new AbortController().signal));
    const args = s.calls[0]!.args;
    const overrides = args.filter((a, i) => args[i - 1] === '-c');
    expect(overrides).toEqual(expect.arrayContaining([
      'model_provider="aico_gateway"',
      'model_providers.aico_gateway.base_url="http://localhost:20128/v1"',
      'model_providers.aico_gateway.env_key="AICO_GATEWAY_KEY"',
      'model_providers.aico_gateway.requires_openai_auth=false',
    ]));
    expect(args[args.indexOf('-m') + 1]).toBe('auto/coding');
    expect(args.join(' ')).not.toContain('sk-omni');
    expect(s.calls[0]!.opts.env).toEqual({ Path: 'C:\bin', SystemRoot: 'C:\Windows', AICO_GATEWAY_KEY: 'sk-omni' });
    expect(args.slice(0, 2)).toEqual(['exec', '--json']);
    expect(args[args.indexOf('-s') + 1]).toBe('workspace-write');
  });

  it('does_not_double_the_v1_suffix', async () => {
    const p = loadProfiles({ profiles: [{ ...gwProfile, apiKeyEnv: 'OMNIROUTE_API_KEY', baseUrl: 'http://localhost:20128/v1' }] })[0]!;
    const s = setup((c) => c.finish(0, ok));
    await collect(new CodexRunner({ profile: p, spawn: s.spawn, baseEnv: gwEnv, killTree: s.killTree }).run(spec, new AbortController().signal));
    expect(s.calls[0]!.args).toContain('model_providers.aico_gateway.base_url="http://localhost:20128/v1"');
  });
});

describe('CodexRunner chat turns', () => {
  it('prepends_the_system_prompt_to_the_stdin_prompt', async () => {
    const s = setup((c) => c.finish(0, ok));
    await collect(new CodexRunner({ profile, spawn: s.spawn, baseEnv, killTree: s.killTree }).run({ ...spec, taskClass: 'chat', systemPrompt: 'You are Dana.' }, new AbortController().signal));
    expect(s.child.stdinData.startsWith('You are Dana.')).toBe(true);
    expect(s.child.stdinData.endsWith('fix it')).toBe(true);
  });
});
