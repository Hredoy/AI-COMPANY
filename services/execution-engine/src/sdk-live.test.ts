import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { modelFor, loadProfiles, profileEnv } from './profiles.js';
import { AgentSdkRunner } from './sdk-runner.js';
import type { RunnerEvent } from './runner.js';

/**
 * Live model run: ONE tiny read-only request in a temp worktree. Runs only with AICO_LIVE_AGENT_TEST=1 and either
 *  - AICO_LIVE_CONFIG_DIR: a dedicated, already logged-in Claude profile directory, or
 *  - AICO_LIVE_PROFILE: the id of a profile in config/profiles.json (e.g. an OmniRoute gateway profile; its key is read
 *    from the environment or the repo-root .env, never printed).
 */
const configDir = process.env.AICO_LIVE_CONFIG_DIR;
const profileId = process.env.AICO_LIVE_PROFILE;
const live = process.env.AICO_LIVE_AGENT_TEST === '1' && (!!configDir || !!profileId);

function rootEnvValue(name: string): string | undefined {
  if (process.env[name]) return process.env[name];
  const file = fileURLToPath(new URL('../../../.env', import.meta.url));
  if (!existsSync(file)) return undefined;
  const m = new RegExp(`^${name}=(.*)$`, 'm').exec(readFileSync(file, 'utf8'));
  return m?.[1]?.trim() || undefined;
}

describe.skipIf(!live)('live agent run', () => {
  it('answers_a_read_only_question', async () => {
    const wt = mkdtempSync(join(tmpdir(), 'aico-live-'));
    execFileSync('git', ['init', '-b', 'main'], { cwd: wt });
    writeFileSync(join(wt, 'hello.txt'), 'the secret word is pineapple');

    let extraEnv: Record<string, string>;
    let model: string | undefined;
    if (profileId) {
      const file = fileURLToPath(new URL('../../../config/profiles.json', import.meta.url));
      const p = loadProfiles(JSON.parse(readFileSync(file, 'utf8'))).find((x) => x.id === profileId);
      if (!p) throw new Error(`Profile ${profileId} not found in config/profiles.json`);
      const env: Record<string, string | undefined> = { ...process.env };
      if (p.apiKeyEnv) env[p.apiKeyEnv] = rootEnvValue(p.apiKeyEnv);
      extraEnv = profileEnv(p, env);
      model = modelFor(p, 'qa');
    } else {
      extraEnv = { CLAUDE_CONFIG_DIR: configDir! };
    }

    const events: RunnerEvent[] = [];
    const runner = new AgentSdkRunner();
    for await (const e of runner.run({
      prompt: 'Read hello.txt and reply with the secret word only.', worktree: wt, taskClass: 'qa', taskCapCents: 100, maxTurns: 5,
      extraEnv, ...(model ? { model } : {}),
      ...(process.env.AICO_CLAUDE_EXE ? { pathToClaudeCodeExecutable: process.env.AICO_CLAUDE_EXE } : {}),
    }, new AbortController().signal)) events.push(e);
    console.log('live events:', JSON.stringify(events.map((e) => (e.kind === 'progress' ? { kind: e.kind, text: e.text.slice(0, 80) } : e))));
    expect(events.at(-1)).toEqual({ kind: 'finished', outcome: 'success' });
    expect(events.some((e) => e.kind === 'progress' && /pineapple/i.test(e.text))).toBe(true);
  }, 180_000);
});
