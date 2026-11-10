import { modelFor, type Profile } from '@aico/execution-engine';
import { executeTurn, TurnError, type ExecDeps } from './turns.js';

export interface ProfileTestResult {
  ok: true;
  text: string;
  ms: number;
  cents: number;
  /** True only when a scripted demo profile produced the text (never a real model). */
  simulated: boolean;
  model: string | null;
  profile: string;
}

const PROMPT = 'Reply with the single word: ready';
const SYSTEM = 'You are a connectivity check. Answer with exactly one word.';

export interface TesterDeps extends ExecDeps {
  /** Epoch ms until which the profile is cooling down after a rate limit, or null. */
  cooling: (profileId: string) => number | null;
  /** Overall limit for the model to answer; default 60 s. */
  timeoutMs?: number;
  now?: () => number;
}

/**
 * A live test of ONE specific profile: a fixed one-word prompt, no tools, a scratch directory, one test at a time
 * across the whole worker-manager. It bypasses the scheduler's choice on purpose (so a disabled profile can be
 * verified), and refuses a profile that is cooling down so it cannot make a rate limit worse.
 */
export class ProfileTester {
  private busy = false;

  constructor(private d: TesterDeps) {}

  async run(profile: Profile): Promise<ProfileTestResult> {
    const now = (this.d.now ?? Date.now)();
    const until = this.d.cooling(profile.id);
    if (until !== null && until > now) throw new TurnError('This profile is cooling down after a rate limit.', 'cooling', 409);
    if (this.busy) throw new TurnError('Another test is running; wait for it to finish.', 'busy', 409);
    this.busy = true;
    const started = Date.now();
    try {
      const r = await executeTurn(
        profile,
        { employeeId: 'llm-test', system: SYSTEM, messages: [{ role: 'user', content: PROMPT }], kind: 'chat', timeoutMs: this.d.timeoutMs ?? 60_000 },
        this.d,
      );
      return { ok: true, text: r.text, ms: Date.now() - started, cents: r.cents, simulated: r.simulated, model: modelFor(profile, 'chat') ?? null, profile: profile.id };
    } finally {
      this.busy = false;
    }
  }
}
