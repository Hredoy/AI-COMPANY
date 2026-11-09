import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { loadConfig, loadRootEnv } from './config';

export interface TestRedis {
  redis: Redis;
  prefix: string;
  stream: string;
  cleanup: () => Promise<void>;
}

/** Real Redis (the local aico container) with a unique key prefix per test run. */
export async function testRedis(): Promise<TestRedis> {
  loadRootEnv();
  const c = loadConfig();
  const redis = new Redis({ host: c.redis.host, port: c.redis.port, password: c.redis.password, maxRetriesPerRequest: 2 });
  const prefix = `test:${randomUUID()}`;
  const stream = `${prefix}:events`;
  return {
    redis, prefix, stream,
    cleanup: async () => {
      const keys = await redis.keys(`${prefix}*`);
      if (keys.length) await redis.del(...keys);
      redis.disconnect();
    },
  };
}

export async function waitFor(cond: () => boolean | Promise<boolean>, ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await cond()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('waitFor timed out');
}

let n = 0;
export const mkEvent = (type: string, at: string, employee_id = 'BE-001', data: Record<string, unknown> = {}, id = `ev-${++n}-${randomUUID()}`) =>
  ({ v: 1, id, type, occurred_at: at, origin: 'test', employee_id, data });
