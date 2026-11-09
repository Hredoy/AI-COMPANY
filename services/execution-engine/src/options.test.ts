import { describe, expect, it } from 'vitest';
import { buildOptions } from './options.js';

const base = {
  worktree: 'E:\\work\\erp\\wt1',
  taskClass: 'coding' as const,
  baseEnv: {
    Path: 'C:\\bin', SystemRoot: 'C:\\Windows', TEMP: 'C:\\t', ANTHROPIC_API_KEY: 'sk-secret', GITHUB_TOKEN: 'ghp_x', DATABASE_URL: 'postgres://x', AWS_SECRET_ACCESS_KEY: 'a',
  } as Record<string, string>,
};

describe('options', () => {
  it('env_contains_only_path_essentials_and_credential', () => {
    const o = buildOptions({ ...base, extraEnv: { CLAUDE_CONFIG_DIR: 'E:\\profiles\\aico' } });
    expect(Object.keys(o.env).sort()).toEqual(['CLAUDE_CONFIG_DIR', 'Path', 'SystemRoot', 'TEMP']);
    const s = JSON.stringify(o.env);
    for (const leaked of ['sk-secret', 'ghp_x', 'postgres', 'AWS']) expect(s).not.toContain(leaked);
    const withKey = buildOptions({ ...base, extraEnv: { ANTHROPIC_API_KEY: 'sk-secret' } });
    expect(withKey.env.ANTHROPIC_API_KEY).toBe('sk-secret');
    expect(withKey.env.GITHUB_TOKEN).toBeUndefined();
  });

  it('options_set_cwd_dontAsk_no_settings_and_budget_headroom', () => {
    const o = buildOptions({ ...base, taskCapCents: 1000, projectRemainingCents: 500, maxTurns: undefined });
    expect(o.cwd).toBe(base.worktree);
    expect(o.permissionMode).toBe('dontAsk');
    expect(o.settingSources).toEqual([]);
    expect(o.maxTurns).toBe(40);
    expect(o.maxBudgetUsd).toBeCloseTo(4.0, 5); // min(1000,500)=500 cents, 20% headroom => $4.00
    expect(o.abortController).toBeInstanceOf(AbortController);
    expect(o.allowedTools).toEqual(expect.arrayContaining(['Read', 'Write', 'Edit', 'Bash']));
    expect(o.disallowedTools).toEqual(expect.arrayContaining(['Bash(git push *)', 'Bash(git branch -D *)']));
    const qa = buildOptions({ ...base, taskClass: 'qa' });
    expect(qa.allowedTools).not.toContain('Write');
    expect(qa.allowedTools).not.toContain('Edit');
    expect(buildOptions({ ...base, taskCapCents: 100, maxTurns: 5 }).maxTurns).toBe(5);
  });

  it('refuses_zero_budget', () => {
    expect(() => buildOptions({ ...base, projectRemainingCents: 0 })).toThrow(/budget/i);
  });
});

describe('chat class', () => {
  it('chat_class_has_no_tools_one_turn_and_carries_the_system_prompt', () => {
    const o = buildOptions({ ...base, taskClass: 'chat', systemPrompt: 'You are Dana, a backend engineer.' });
    expect(o.allowedTools).toEqual([]);
    expect(o.maxTurns).toBe(1);
    expect(o.permissionMode).toBe('dontAsk');
    expect(o.settingSources).toEqual([]);
    expect(o.systemPrompt).toBe('You are Dana, a backend engineer.');
    expect(buildOptions({ ...base, taskClass: 'coding' }).systemPrompt).toBeUndefined();
    expect(buildOptions({ ...base, taskClass: 'chat', maxTurns: 3 }).maxTurns).toBe(3);
  });
});
