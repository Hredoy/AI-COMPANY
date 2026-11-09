import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AgentSdkRunner } from './sdk-runner.js';
import type { RunnerEvent } from './runner.js';

/**
 * Live model run: ONE tiny read-only request in a temp worktree.
 * Runs only with AICO_LIVE_AGENT_TEST=1 and AICO_LIVE_CONFIG_DIR pointing at a dedicated, already
 * logged-in profile directory (CLAUDE_CONFIG_DIR=<dir> claude auth login, done by the CEO in a terminal).
 */
const live = process.env.AICO_LIVE_AGENT_TEST === '1' && !!process.env.AICO_LIVE_CONFIG_DIR;

describe.skipIf(!live)('live agent run', () => {
  it('answers_a_read_only_question', async () => {
    const wt = mkdtempSync(join(tmpdir(), 'aico-live-'));
    execFileSync('git', ['init', '-b', 'main'], { cwd: wt });
    writeFileSync(join(wt, 'hello.txt'), 'the secret word is pineapple');
    const events: RunnerEvent[] = [];
    const runner = new AgentSdkRunner();
    for await (const e of runner.run({
      prompt: 'Read hello.txt and reply with the secret word only.', worktree: wt, taskClass: 'qa', taskCapCents: 100, maxTurns: 5,
      extraEnv: { CLAUDE_CONFIG_DIR: process.env.AICO_LIVE_CONFIG_DIR! },
      ...(process.env.AICO_CLAUDE_EXE ? { pathToClaudeCodeExecutable: process.env.AICO_CLAUDE_EXE } : {}),
    }, new AbortController().signal)) events.push(e);
    expect(events.at(-1)).toEqual({ kind: 'finished', outcome: 'success' });
    expect(events.some((e) => e.kind === 'progress' && /pineapple/i.test(e.text))).toBe(true);
  }, 180_000);
});
