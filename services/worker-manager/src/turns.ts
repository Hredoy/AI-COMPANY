import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { modelFor, profileEnv, type Profile, type Runner } from '@aico/execution-engine';
import type { Dispatcher } from './dispatch.js';

export interface TurnRequest {
  employeeId: string;
  system: string;
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  kind: 'chat' | 'meeting' | 'report';
  /** Overall limit for the model to answer once a profile is free. */
  timeoutMs?: number;
}

export interface TurnResult {
  text: string;
  cents: number;
  /** True only when a scripted demo profile produced the text (never a real model). */
  simulated: boolean;
  profile: string;
}

export interface TurnDeps {
  dispatcher: Dispatcher;
  runnerFor: (profile: Profile) => Runner;
  baseEnv: Record<string, string | undefined>;
  onRateLimited?: (profileId: string, retryAfterSec?: number) => void;
  isSimulated?: (profile: Profile) => boolean;
  /** How long a request may wait for a free profile before giving up (503). */
  deadlineMs?: number;
}

/** A turn that could not be answered, with a stable reason and the HTTP status to report. */
export class TurnError extends Error {
  constructor(message: string, public readonly reason: string, public readonly httpStatus: number) {
    super(message);
  }
}

const DEFAULT_RUN_MS = 120_000;
const DEFAULT_WAIT_MS = 30_000;

/** Several messages become one prompt (the SDK takes a single prompt string). */
function flatten(messages: TurnRequest['messages']): string {
  if (messages.length === 1) return messages[0]!.content;
  const lines = messages.map((m) => `${m.role === 'user' ? 'User' : 'You'}: ${m.content}`).join('\n\n');
  return `${lines}\n\nReply as yourself to the last user message.`;
}

/**
 * One tool-less model turn for an employee (chat, meeting speech, meeting report). It borrows a profile through the
 * same dispatcher as coding sessions (limits, cooldowns, preflight), runs in a throwaway scratch directory (never a
 * repository worktree) and always releases its slot.
 */
export async function runTurn(req: TurnRequest, deps: TurnDeps): Promise<TurnResult> {
  const id = `turn-${crypto.randomUUID()}`;
  let timer: NodeJS.Timeout | undefined;
  const profile = await Promise.race<Profile | 'timeout'>([
    deps.dispatcher.acquire({ id, class: 'chat', projectPriority: 1 }),
    new Promise<'timeout'>((resolve) => { timer = setTimeout(() => resolve('timeout'), deps.deadlineMs ?? DEFAULT_WAIT_MS); }),
  ]);
  clearTimeout(timer);
  if (profile === 'timeout') {
    deps.dispatcher.cancel(id);
    throw new TurnError('No execution profile is free to answer right now.', 'no_profile', 503);
  }

  try {
    return await executeTurn(profile, req, deps);
  } finally {
    deps.dispatcher.release(id);
  }
}

/** What a turn needs once a profile has been chosen (the profile test uses this directly, pinned to one profile). */
export type ExecDeps = Pick<TurnDeps, 'runnerFor' | 'baseEnv' | 'onRateLimited' | 'isSimulated'>;

/** Runs one tool-less turn on the given profile in a throwaway scratch directory. The caller owns any scheduler slot. */
export async function executeTurn(profile: Profile, req: TurnRequest, deps: ExecDeps): Promise<TurnResult> {
  const scratch = await mkdtemp(path.join(tmpdir(), 'aico-turn-'));
  const ac = new AbortController();
  const runTimer = setTimeout(() => ac.abort(), req.timeoutMs ?? DEFAULT_RUN_MS);
  const parts: string[] = [];
  let cents = 0;
  let finished: { outcome: 'success' | 'failed'; reason?: string } | null = null;
  try {
    const model = modelFor(profile, 'chat');
    const spec = {
      prompt: flatten(req.messages), systemPrompt: req.system, worktree: scratch, taskClass: 'chat' as const,
      extraEnv: profileEnv(profile, deps.baseEnv), ...(model ? { model } : {}),
    };
    for await (const ev of deps.runnerFor(profile).run(spec, ac.signal)) {
      if (ev.kind === 'progress') parts.push(ev.text);
      else if (ev.kind === 'cost') cents += ev.cents;
      else if (ev.kind === 'rate_limited') deps.onRateLimited?.(profile.id, ev.retryAfterSec);
      else if (ev.kind === 'finished') { finished = { outcome: ev.outcome, ...(ev.reason ? { reason: ev.reason } : {}) }; break; }
    }
  } catch (e) {
    throw new TurnError((e as Error).message, 'startup', 502);
  } finally {
    clearTimeout(runTimer);
    await rm(scratch, { recursive: true, force: true }).catch(() => {});
  }

  const done = finished as { outcome: 'success' | 'failed'; reason?: string } | null;
  if (ac.signal.aborted) throw new TurnError('The model took too long to answer.', 'timeout', 504);
  if (!done || done.outcome !== 'success') throw new TurnError(`The run failed (${done?.reason ?? 'no result'}).`, done?.reason ?? 'execution_error', 502);
  const text = parts.join('\n').trim();
  if (!text) throw new TurnError('The model returned no text.', 'empty_reply', 502);
  return { text, cents, simulated: deps.isSimulated?.(profile) ?? false, profile: profile.id };
}
