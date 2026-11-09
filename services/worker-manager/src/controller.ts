import { ApiError, type ApiClient } from './api.js';
import type { Dispatcher } from './dispatch.js';
import { buildJob, parseJobRequest, ValidationError, type RepoInfo } from './enqueue.js';
import type { JobQueue } from './queue.js';
import { parseTurnRequest } from './enqueue.js';
import type { TurnRequest, TurnResult } from './turns.js';

export interface ControllerDeps {
  api: Pick<ApiClient, 'getRepository'>;
  queue: JobQueue;
  dispatcher: Dispatcher;
  /** Runs one tool-less model turn (chat, meeting speech, report). */
  turn: (req: TurnRequest) => Promise<TurnResult>;
  config: { worktreesRoot: string; limits: { global: number; coding: number; qa: number; chat?: number } };
}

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

  pause(): void { this.d.dispatcher.pause(); }
  resume(): void { this.d.dispatcher.resume(); }
}
