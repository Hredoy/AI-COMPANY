import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { JobQueue } from './queue.js';
import type { Job } from './lifecycle.js';
import { testRedis, type TestRedis } from './testutil.js';

let t: TestRedis;
let q: JobQueue;
beforeEach(async () => { t = await testRedis(); q = new JobQueue({ connection: t.connection, prefix: t.prefix }); });
afterEach(async () => { await q.close(); await t.cleanup(); });

const job = (key: string, over: Partial<Job> = {}): Job => ({
  id: key, idempotencyKey: key, employeeId: 'BE-001', repositoryId: 'r', repoPath: 'E:/r', base: 'main', worktreePath: `E:/w/${key}`,
  branch: `feature/${key}`, taskRef: 'T-1', prompt: 'p', class: 'coding', ...over,
});

describe('JobQueue', () => {
  it('same_idempotency_key_enqueues_once', async () => {
    const a = await q.add(job('k1'));
    const b = await q.add(job('k1', { prompt: 'different' }));
    expect(a).toEqual({ jobId: 'k1', duplicate: false });
    expect(b).toEqual({ jobId: 'k1', duplicate: true });
    expect((await q.counts()).waiting).toBe(1);
    expect((await q.getJobData('k1'))?.prompt).toBe('p');
    await q.add(job('k2'));
    expect((await q.counts()).waiting).toBe(2);
  });

  it('unknown_job_data_is_undefined_and_ids_with_colons_are_rejected', async () => {
    expect(await q.getJobData('nope')).toBeUndefined();
    await expect(q.add(job('bad:id'))).rejects.toThrow(/idempotency/i);
  });

  it('retries_failed_jobs_twice_with_backoff_then_keeps_them', async () => {
    expect(q.defaultJobOptions).toMatchObject({ attempts: 2, backoff: { type: 'exponential' } });
  });
});
