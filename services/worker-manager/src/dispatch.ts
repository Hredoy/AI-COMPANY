import type { Profile, TaskClass } from '@aico/execution-engine';
import type { Scheduler, SchedJob } from './scheduler.js';

type Waiting = { id: string; class: TaskClass; projectPriority?: number | undefined; deadline?: string | null | undefined; enqueuedAt?: number | undefined; retrySafe?: boolean | undefined };

/** Turns scheduler decisions into resolved promises: a queue worker awaits `acquire` until a profile is free. */
export class Dispatcher {
  private waiters = new Map<string, (p: Profile) => void>();
  private pumping = false;
  private again = false;

  constructor(readonly scheduler: Scheduler<SchedJob>) {}

  acquire(job: Waiting): Promise<Profile> {
    return new Promise((resolve) => {
      this.waiters.set(job.id, resolve);
      this.scheduler.enqueue({ id: job.id, class: job.class, projectPriority: job.projectPriority ?? 3, deadline: job.deadline ?? null, enqueuedAt: job.enqueuedAt ?? Date.now(), retrySafe: job.retrySafe });
      void this.pump();
    });
  }

  /** Gives up waiting for a slot. The job leaves the scheduler queue and nothing will resolve its promise later. */
  cancel(jobId: string): boolean {
    this.waiters.delete(jobId);
    return this.scheduler.dequeue(jobId);
  }

  release(jobId: string): void {
    this.scheduler.release(jobId);
    void this.pump();
  }

  pause(): void { this.scheduler.pause(); }

  resume(): void {
    this.scheduler.resume();
    void this.pump();
  }

  /** Starts every job that can start now. Safe to call from timers (e.g. when a cooldown ends). */
  async pump(): Promise<void> {
    if (this.pumping) { this.again = true; return; }
    this.pumping = true;
    try {
      do {
        this.again = false;
        for (let a = await this.scheduler.tryStart(); a; a = await this.scheduler.tryStart()) {
          const w = this.waiters.get(a.job.id);
          this.waiters.delete(a.job.id);
          w?.(a.profile);
        }
      } while (this.again);
    } finally {
      this.pumping = false;
    }
  }
}
