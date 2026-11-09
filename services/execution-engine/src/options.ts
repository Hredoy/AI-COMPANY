import type { TaskClass } from './runner.js';

/** The subset of Claude Agent SDK `Options` this platform sets. Structural, so it needs no SDK import. */
export interface SdkOptions {
  cwd: string;
  allowedTools: string[];
  disallowedTools: string[];
  permissionMode: 'dontAsk';
  settingSources: never[];
  maxTurns: number;
  maxBudgetUsd: number;
  systemPrompt?: string;
  env: Record<string, string>;
  abortController: AbortController;
  model?: string;
  resume?: string;
  pathToClaudeCodeExecutable?: string;
}

export interface OptionsSpec {
  worktree: string;
  taskClass: TaskClass;
  baseEnv: Record<string, string | undefined>;
  extraEnv?: Record<string, string>;
  model?: string;
  maxTurns?: number;
  systemPrompt?: string;
  taskCapCents?: number;
  projectRemainingCents?: number;
  resume?: string;
  pathToClaudeCodeExecutable?: string;
  abortController?: AbortController;
}

export const DEFAULT_MAX_TURNS = 40;
export const DEFAULT_BUDGET_CENTS = 500;
export const BUDGET_HEADROOM = 0.8; // leave 20% because the SDK budget is a client-side estimate

const ENV_ESSENTIALS = ['PATH', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR', 'COMSPEC', 'PATHEXT'];

const TOOLS: Record<TaskClass, string[]> = {
  coding: ['Read', 'Write', 'Edit', 'Glob', 'Grep', 'Bash'],
  qa: ['Read', 'Glob', 'Grep', 'Bash'],
  // Chat and meeting turns are plain conversation: no tool is pre-approved, so under dontAsk every tool call is denied.
  chat: [],
};

const DENIED = [
  'Bash(git push *)', 'Bash(git branch -D *)', 'Bash(git branch -d *)', 'Bash(git merge *)', 'Bash(git reset --hard origin*)',
  'Bash(git * --force*)', 'Bash(rm -rf /*)',
];

/** Process environment for the SDK subprocess: essentials + exactly what the caller passes in `extraEnv`. */
export function scrubEnv(base: Record<string, string | undefined>, extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(base)) {
    if (v !== undefined && ENV_ESSENTIALS.includes(k.toUpperCase())) env[k] = v;
  }
  return { ...env, ...extra };
}

export function buildOptions(spec: OptionsSpec): SdkOptions {
  const caps = [spec.taskCapCents, spec.projectRemainingCents].filter((c): c is number => c !== undefined);
  const cents = caps.length ? Math.min(...caps) : DEFAULT_BUDGET_CENTS;
  if (cents <= 0) throw new Error('No budget available for this session.');
  const o: SdkOptions = {
    cwd: spec.worktree,
    allowedTools: [...TOOLS[spec.taskClass]],
    disallowedTools: [...DENIED],
    permissionMode: 'dontAsk',
    settingSources: [],
    maxTurns: spec.maxTurns ?? (spec.taskClass === 'chat' ? 1 : DEFAULT_MAX_TURNS),
    maxBudgetUsd: (cents * BUDGET_HEADROOM) / 100,
    env: scrubEnv(spec.baseEnv, spec.extraEnv),
    abortController: spec.abortController ?? new AbortController(),
  };
  if (spec.model) o.model = spec.model;
  if (spec.systemPrompt) o.systemPrompt = spec.systemPrompt;
  if (spec.resume) o.resume = spec.resume;
  if (spec.pathToClaudeCodeExecutable) o.pathToClaudeCodeExecutable = spec.pathToClaudeCodeExecutable;
  return o;
}
