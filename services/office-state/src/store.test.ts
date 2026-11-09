import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { EmployeeState } from '@aico/events';
import { RedisStore, MemoryStore, type StateStore } from './store';
import { testRedis, type TestRedis } from './testutil';

const st = (id: string): EmployeeState => ({
  employee_id: id, status: 'working', activity: 'Working', task_ref: 'X-1', project_key: 'X', blocker: null, last_outcome: null, reason: null,
  origin: 'test', since: '2026-11-09T12:00:00.000Z', last_heartbeat: '2026-11-09T12:00:00.000Z', updated_at: '2026-11-09T12:00:00.000Z', prev_status: null,
});

function contract(name: string, make: () => Promise<{ store: StateStore; reopen?: () => StateStore; done: () => Promise<void> }>) {
  describe(name, () => {
    let ctx: Awaited<ReturnType<typeof make>>;
    beforeEach(async () => { ctx = await make(); });
    afterEach(async () => { await ctx.done(); });

    it('puts and gets state, and lists all', async () => {
      await ctx.store.put(st('BE-001'));
      await ctx.store.put(st('FE-001'));
      expect((await ctx.store.get('BE-001'))?.task_ref).toBe('X-1');
      expect(Object.keys(await ctx.store.all()).sort()).toEqual(['BE-001', 'FE-001']);
      expect(await ctx.store.get('NOPE-001')).toBeUndefined();
    });

    it('markSeen is true once per event id', async () => {
      expect(await ctx.store.markSeen('e1')).toBe(true);
      expect(await ctx.store.markSeen('e1')).toBe(false);
      expect(await ctx.store.markSeen('e2')).toBe(true);
    });

    it('seq is monotonic', async () => {
      const a = await ctx.store.nextSeq();
      const b = await ctx.store.nextSeq();
      expect(b).toBe(a + 1);
      expect(await ctx.store.currentSeq()).toBe(b);
    });

    it('cursor round-trips and defaults to null', async () => {
      expect(await ctx.store.getCursor()).toBeNull();
      await ctx.store.setCursor('123-0');
      expect(await ctx.store.getCursor()).toBe('123-0');
    });
  });
}

contract('MemoryStore', async () => ({ store: new MemoryStore(), done: async () => {} }));
contract('RedisStore', async () => {
  const t = await testRedis();
  return { store: new RedisStore(t.redis, t.prefix), done: t.cleanup };
});

describe('RedisStore persistence', () => {
  let t: TestRedis;
  beforeEach(async () => { t = await testRedis(); });
  afterEach(async () => { await t.cleanup(); });

  it('state survives store reconstruction', async () => {
    await new RedisStore(t.redis, t.prefix).put(st('BE-001'));
    const again = new RedisStore(t.redis, t.prefix);
    expect((await again.get('BE-001'))?.status).toBe('working');
    expect(Object.keys(await again.all())).toEqual(['BE-001']);
  });

  it('a corrupt stored value is skipped, not fatal', async () => {
    const s = new RedisStore(t.redis, t.prefix);
    await s.put(st('BE-001'));
    await t.redis.hset(`${t.prefix}:state`, 'BAD-001', '{not json');
    expect(Object.keys(await s.all())).toEqual(['BE-001']);
  });
});
