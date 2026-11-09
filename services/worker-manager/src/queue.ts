import { Queue, Worker, type Processor } from 'bullmq';
import type { Job } from './lifecycle.js';

export interface RedisConnection {
  host: string;
  port: number;
  password: string | undefined;
}

const KEY_RE = /^[A-Za-z0-9._-]{1,120}$/;

/** Durable inbox for jobs (BullMQ). The idempotency key is the job id, so a retried request enqueues once. */
export class JobQueue {
  readonly defaultJobOptions = {
    attempts: 2,
    backoff: { type: 'exponential' as const, delay: 5000 },
    removeOnComplete: { age: 7 * 24 * 3600 },
    removeOnFail: { age: 7 * 24 * 3600 },
  };

  private queue: Queue;
  private workers: Worker[] = [];

  /** BullMQ queue names may not contain ":"; this is the "aico:jobs" queue of the plan, spelled with a dash. */
  constructor(private o: { connection: RedisConnection; prefix: string; name?: string }) {
    this.queue = new Queue(o.name ?? 'aico-jobs', { connection: this.conn(), prefix: o.prefix, defaultJobOptions: this.defaultJobOptions });
  }

  private conn() {
    return { ...this.o.connection, maxRetriesPerRequest: null };
  }

  async add(job: Job): Promise<{ jobId: string; duplicate: boolean }> {
    if (!KEY_RE.test(job.idempotencyKey)) throw new Error('Invalid idempotency key (letters, digits, dot, dash, underscore; no colon).');
    const existing = await this.queue.getJob(job.idempotencyKey);
    if (existing) return { jobId: job.idempotencyKey, duplicate: true };
    await this.queue.add('run', job, { jobId: job.idempotencyKey });
    return { jobId: job.idempotencyKey, duplicate: false };
  }

  async getJobData(id: string): Promise<Job | undefined> {
    return (await this.queue.getJob(id))?.data as Job | undefined;
  }

  /** True when a recovery job for this session is still waiting or running. */
  async hasPendingRecovery(sessionId: string): Promise<boolean> {
    const jobs = await this.queue.getJobs(['waiting', 'active', 'delayed', 'prioritized']);
    return jobs.some((j) => (j.data as Job).recoveryOf === sessionId);
  }

  async counts(): Promise<{ waiting: number; active: number; delayed: number; failed: number }> {
    const c = await this.queue.getJobCounts('waiting', 'active', 'delayed', 'failed');
    return { waiting: c.waiting ?? 0, active: c.active ?? 0, delayed: c.delayed ?? 0, failed: c.failed ?? 0 };
  }

  createWorker(processor: Processor<Job>, concurrency: number): Worker<Job> {
    const w = new Worker<Job>(this.o.name ?? 'aico-jobs', processor, { connection: this.conn(), prefix: this.o.prefix, concurrency });
    this.workers.push(w);
    return w;
  }

  async close(): Promise<void> {
    await Promise.all(this.workers.map((w) => w.close()));
    await this.queue.close();
  }
}
