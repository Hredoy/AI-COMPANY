export type TaskClass = 'coding' | 'qa' | 'chat';

export interface RunnerSpec {
  prompt: string;
  /** Persona/instructions for chat-style turns (SDK systemPrompt; prepended for Codex). */
  systemPrompt?: string;
  /** For chat turns this is a scratch directory, never a repository worktree. */
  worktree: string;
  taskClass: TaskClass;
  model?: string;
  maxTurns?: number;
  taskCapCents?: number;
  projectRemainingCents?: number;
  /** Resume a previous SDK session (recovery). */
  resume?: string;
  /** Extra env for the child process: the profile's config dir or the single named credential variable. Never anything else. */
  extraEnv?: Record<string, string>;
  /** Absolute path to the user's installed `claude` executable. */
  pathToClaudeCodeExecutable?: string;
}

export type FinishReason =
  | 'auth' | 'startup' | 'aborted' | 'max_turns' | 'budget_exceeded' | 'execution_error' | 'structured_output' | 'error' | 'rate_limited';

export type RunnerEvent =
  | { kind: 'started'; sdkSessionId: string }
  | { kind: 'progress'; text: string }
  | { kind: 'blocked'; reason: string }
  | { kind: 'rate_limited'; retryAfterSec?: number }
  | { kind: 'cost'; cents: number }
  | { kind: 'finished'; outcome: 'success' | 'failed'; reason?: FinishReason };

/** A runner never throws for operational failures: it ends the stream with `finished{failed, reason}`. */
export interface Runner {
  run(spec: RunnerSpec, signal: AbortSignal): AsyncIterable<RunnerEvent>;
}
