import type { PreflightResult, Profile, TaskClass } from '@aico/execution-engine';

export interface SchedJob {
  id: string;
  class: TaskClass;
  /** Project priority 1 (highest) to 5. */
  projectPriority: number;
  /** ISO date or null. */
  deadline: string | null;
  enqueuedAt: number;
  /** Safe to start on a CEO-configured fallback profile (read-only, or explicitly marked). */
  retrySafe?: boolean | undefined;
}

export interface SchedulerOptions {
  profiles: Profile[];
  limits: { global: number; coding: number; qa: number; chat?: number };
  preflight: (p: Profile) => Promise<PreflightResult>;
  now?: () => number;
  preflightTtlMs?: number;
}

export interface ProfileStatus {
  id: string;
  enabled: boolean;
  active: number;
  maxConcurrent: number;
  coolingUntil: number | null;
  ok?: boolean;
  reason?: string;
  loginExpiresAt?: string;
}

/**
 * Decides which waiting job may start on which profile. Pure bookkeeping: it starts nothing itself.
 * A job names a task class, never a credential; a rate-limited profile cools down and its jobs simply wait.
 */
export class Scheduler<J extends SchedJob> {
  private queue: J[] = [];
  private active = new Map<string, { job: J; profileId: string }>();
  private cooling = new Map<string, number>();
  private pre = new Map<string, { at: number; result: PreflightResult }>();
  private paused = false;
  private now: () => number;
  private ttl: number;

  constructor(private o: SchedulerOptions) {
    this.now = o.now ?? Date.now;
    this.ttl = o.preflightTtlMs ?? 30_000;
  }

  enqueue(job: J): void {
    this.queue.push(job);
  }

  cooldown(profileId: string, untilMs: number): void {
    this.cooling.set(profileId, untilMs);
  }

  pause(): void { this.paused = true; }
  resume(): void { this.paused = false; }
  isPaused(): boolean { return this.paused; }

  /** Withdraws a waiting job (e.g. an interactive request that gave up). Returns false if it was not waiting. */
  dequeue(jobId: string): boolean {
    const before = this.queue.length;
    this.queue = this.queue.filter((j) => j.id !== jobId);
    return this.queue.length < before;
  }

  release(jobId: string): void {
    this.active.delete(jobId);
  }

  activeCount(): number { return this.active.size; }

  waiting(): J[] {
    return [...this.queue].sort(compare);
  }

  profileStatus(): ProfileStatus[] {
    return this.o.profiles.map((p) => {
      const pre = this.pre.get(p.id)?.result;
      const until = this.cooling.get(p.id);
      return {
        id: p.id, enabled: p.enabled, maxConcurrent: p.maxConcurrent, active: this.activeOn(p.id),
        coolingUntil: until !== undefined && until > this.now() ? until : null,
        ...(pre ? { ok: pre.ok, ...(pre.reason ? { reason: pre.reason } : {}), ...(pre.loginExpiresAt ? { loginExpiresAt: pre.loginExpiresAt } : {}) } : {}),
      };
    });
  }

  private activeOn(profileId: string): number {
    let n = 0;
    for (const a of this.active.values()) if (a.profileId === profileId) n++;
    return n;
  }

  private activeOfClass(c: TaskClass): number {
    let n = 0;
    for (const a of this.active.values()) if (a.job.class === c) n++;
    return n;
  }

  private async preflightOf(p: Profile): Promise<PreflightResult> {
    const hit = this.pre.get(p.id);
    if (hit && this.now() - hit.at < this.ttl) return hit.result;
    const result = await this.o.preflight(p);
    this.pre.set(p.id, { at: this.now(), result });
    return result;
  }

  /** Starts (reserves) the best job that can run now, or returns null. */
  async tryStart(): Promise<{ job: J; profile: Profile } | null> {
    if (this.paused || this.active.size >= this.o.limits.global) return null;
    const profiles = [...this.o.profiles].filter((p) => p.enabled).sort((a, b) => Number(a.fallbackOnly) - Number(b.fallbackOnly) || a.priority - b.priority);
    for (const job of this.waiting()) {
      if (this.activeOfClass(job.class) >= (job.class === 'chat' ? (this.o.limits.chat ?? 2) : this.o.limits[job.class])) continue;
      for (const p of profiles) {
        if (!p.allowedTaskClasses.includes(job.class) || this.activeOn(p.id) >= p.maxConcurrent) continue;
        if (p.fallbackOnly && !job.retrySafe) continue; // a waiting job is never moved to another provider unless it is safe to retry
        if ((this.cooling.get(p.id) ?? 0) > this.now()) continue;
        if (!(await this.preflightOf(p)).ok) continue;
        this.queue = this.queue.filter((j) => j.id !== job.id);
        this.active.set(job.id, { job, profileId: p.id });
        return { job, profile: p };
      }
    }
    return null;
  }
}

function compare(a: SchedJob, b: SchedJob): number {
  if (a.projectPriority !== b.projectPriority) return a.projectPriority - b.projectPriority;
  if (a.deadline !== b.deadline) {
    if (a.deadline === null) return 1;
    if (b.deadline === null) return -1;
    return a.deadline < b.deadline ? -1 : 1;
  }
  return a.enqueuedAt - b.enqueuedAt;
}
