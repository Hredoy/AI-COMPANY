import { ApiError, type ApiClient } from './api.js';
import type { Dispatcher } from './dispatch.js';
import { buildJob, parseJobRequest, ValidationError, type RepoInfo } from './enqueue.js';
import type { JobQueue } from './queue.js';
import { parseTurnRequest } from './enqueue.js';
import type { TurnRequest, TurnResult } from './turns.js';
import type { PreflightResult, Profile } from '@aico/execution-engine';
import { describeProfile, type ProfileView } from './profile-catalog.js';
import type { ProfileTestResult } from './profile-test.js';
import type { LoginStatus } from './profile-login.js';

export interface ControllerDeps {
  api: Pick<ApiClient, 'getRepository'>;
  queue: JobQueue;
  dispatcher: Dispatcher;
  /** Runs one tool-less model turn (chat, meeting speech, report). */
  turn: (req: TurnRequest) => Promise<TurnResult>;
  config: { worktreesRoot: string; limits: { global: number; coding: number; qa: number; chat?: number } };
  /** Execution profiles, a fresh preflight for any of them (enabled or not), the process environment and a clock: for the LLMs screen. */
  profiles?: Profile[];
  preflight?: (p: Profile) => Promise<PreflightResult>;
  env?: Record<string, string | undefined>;
  now?: () => number;
  /** Live test of one specific profile (the LLMs screen). */
  tester?: { run: (p: Profile) => Promise<ProfileTestResult> };
  /** Starts the vendor's own login flow for a subscription profile. */
  login?: { start: (p: Profile, env: Record<string, string | undefined>) => { started: true }; status: (profileId: string) => LoginStatus };
}

/** The requested thing does not exist (HTTP 404). */
export class NotFoundError extends Error {}

/** What the local control API does; kept separate from HTTP so it can be tested without a socket. */
export class Controller {
  constructor(private d: ControllerDeps) {}

  async submit(raw: unknown): Promise<{ job_id: string; duplicate: boolean }> {
    const req = parseJobRequest(raw);
    let repo: RepoInfo;
    if (req.repo) {
      repo = req.repo; // supplied by the API with the dispatch: no call back (which would deadlock a single-threaded API)
    } else {
      try {
        repo = (await this.d.api.getRepository(req.repositoryId)) as unknown as RepoInfo;
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) throw new ValidationError('Unknown repository.');
        throw e;
      }
    }
    const { jobId, duplicate } = await this.d.queue.add(buildJob(req, repo, this.d.config));
    return { job_id: jobId, duplicate };
  }

  async turn(raw: unknown) {
    const r = await this.d.turn(parseTurnRequest(raw));
    return { text: r.text, cents: r.cents, simulated: r.simulated, profile: r.profile };
  }

  async status() {
    const s = this.d.dispatcher.scheduler;
    return {
      paused: s.isPaused(),
      queue: await this.d.queue.counts(),
      active_sessions: s.activeCount(),
      waiting_for_slot: s.waiting().length,
      limits: this.d.config.limits,
      profiles: s.profileStatus().map(({ id, enabled, active, maxConcurrent, coolingUntil, ok, reason, loginExpiresAt }) => ({
        id, enabled, active, maxConcurrent, coolingUntil, ok, reason, loginExpiresAt,
      })),
    };
  }

  /** Every profile with a fresh status. One failing check never hides the others. */
  async profiles(_refresh = true): Promise<ProfileView[]> {
    const list = this.d.profiles ?? [];
    const now = (this.d.now ?? Date.now)();
    const live = new Map(this.d.dispatcher.scheduler.profileStatus().map((s) => [s.id, s]));
    const pre = await Promise.allSettled(list.map((p) => (this.d.preflight ? this.d.preflight(p) : Promise.resolve({ ok: true } as PreflightResult))));
    return list.map((p, i) => {
      const r = pre[i]!;
      const result: PreflightResult = r.status === 'fulfilled' ? r.value : { ok: false, reason: `Check failed: ${(r.reason as Error).message}` };
      const l = live.get(p.id);
      return describeProfile(p, result, { active: l?.active ?? 0, coolingUntil: l?.coolingUntil ?? null }, this.d.env ?? {}, now);
    });
  }

  /** Runs the live test on exactly this profile (enabled or not). */
  async testProfile(id: string): Promise<ProfileTestResult> {
    const profile = (this.d.profiles ?? []).find((p) => p.id === id);
    if (!profile || !this.d.tester) throw new NotFoundError('Unknown profile.');
    return this.d.tester.run(profile);
  }

  startLogin(id: string): { started: true } {
    const profile = (this.d.profiles ?? []).find((p) => p.id === id);
    if (!profile || !this.d.login) throw new NotFoundError('Unknown profile.');
    return this.d.login.start(profile, this.d.env ?? {});
  }

  loginStatus(id: string): LoginStatus {
    if (!(this.d.profiles ?? []).some((p) => p.id === id) || !this.d.login) throw new NotFoundError('Unknown profile.');
    return this.d.login.status(id);
  }

  pause(): void { this.d.dispatcher.pause(); }
  resume(): void { this.d.dispatcher.resume(); }
}
