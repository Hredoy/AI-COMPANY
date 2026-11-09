import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Bus } from './bus';
import { Engine } from './engine';
import { RedisStore } from './store';
import { mkEvent, testRedis, waitFor, type TestRedis } from './testutil';

const T = (s: number) => new Date(Date.UTC(2026, 10, 9, 12, 0, s)).toISOString();

describe('Bus + Engine (real Redis)', () => {
  let t: TestRedis;
  let buses: Bus[];
  beforeEach(async () => { t = await testRedis(); buses = []; });
  afterEach(async () => { await Promise.all(buses.map((b) => b.stop())); await t.cleanup(); });

  const publish = (e: unknown) => t.redis.xadd(t.stream, '*', 'event', typeof e === 'string' ? e : JSON.stringify(e));
  const start = async () => {
    const store = new RedisStore(t.redis, t.prefix);
    const engine = new Engine(store);
    const bus = new Bus({ redis: t.redis.duplicate(), stream: t.stream, store, handler: (ev) => engine.apply(ev).then((s) => s !== null), blockMs: 100 });
    buses.push(bus);
    await bus.start();
    return { store, engine, bus };
  };

  it('applies a duplicate event id once', async () => {
    const { bus, store } = await start();
    const e = mkEvent('employee.session.started', T(0), 'BE-001', { task_ref: 'ERP-1' }, 'same-id');
    await publish(e);
    await publish(e);
    await waitFor(() => bus.stats.applied + bus.stats.duplicates >= 2);
    expect(bus.stats).toMatchObject({ applied: 1, duplicates: 1 });
    expect((await store.get('BE-001'))?.status).toBe('working');
  });

  it('counts invalid json and unknown types, skips them and keeps running', async () => {
    const { bus, store } = await start();
    await publish('{not json');
    await publish({ v: 1, id: 'x', type: 'employee.nope', occurred_at: T(0), origin: 't', employee_id: 'BE-001', data: {} });
    await publish(mkEvent('employee.session.started', T(1), 'FE-001'));
    await waitFor(() => bus.stats.applied === 1);
    expect(bus.stats.invalid).toBe(2);
    expect((await store.get('FE-001'))?.status).toBe('working');
  });

  it('counts out-of-order events as ignored', async () => {
    const { bus } = await start();
    await publish(mkEvent('employee.session.started', T(10)));
    await publish(mkEvent('employee.session.waiting', T(5)));
    await waitFor(() => bus.stats.applied + bus.stats.ignored >= 2);
    expect(bus.stats).toMatchObject({ applied: 1, ignored: 1 });
  });

  it('resumes after the last stream id without reapplying after a restart', async () => {
    const first = await start();
    await publish(mkEvent('employee.session.started', T(0), 'BE-001'));
    await publish(mkEvent('employee.session.started', T(1), 'BE-002'));
    await waitFor(() => first.bus.stats.applied === 2);
    await first.bus.stop();

    const second = await start();
    await publish(mkEvent('employee.session.started', T(2), 'BE-003'));
    await waitFor(() => second.bus.stats.applied === 1);
    await new Promise((r) => setTimeout(r, 300));
    expect(second.bus.stats).toMatchObject({ applied: 1, duplicates: 0, invalid: 0 });
    expect(Object.keys(await second.store.all()).sort()).toEqual(['BE-001', 'BE-002', 'BE-003']);
  });

  it('a handler error is counted and does not stop the consumer', async () => {
    const store = new RedisStore(t.redis, t.prefix);
    let calls = 0;
    const bus = new Bus({
      redis: t.redis.duplicate(), stream: t.stream, store, blockMs: 100,
      handler: async () => { calls++; if (calls === 1) throw new Error('boom'); return true; },
    });
    buses.push(bus);
    await bus.start();
    await publish(mkEvent('employee.session.started', T(0)));
    await publish(mkEvent('employee.session.started', T(1), 'FE-001'));
    await waitFor(() => bus.stats.applied === 1);
    expect(bus.stats.errors).toBe(1);
  });
});
