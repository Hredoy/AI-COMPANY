import { describe, expect, it } from 'vitest';
import { loadProfiles } from '@aico/execution-engine';
import { Dispatcher } from './dispatch.js';
import { Scheduler, type SchedJob } from './scheduler.js';
import { sleep } from './testutil.js';

const profiles = loadProfiles({ profiles: [{ id: 'p1', name: 'p', kind: 'claude-code', authMode: 'subscription', configDir: 'E:\\x', allowedTaskClasses: ['coding'], maxConcurrent: 2 }] });
const mk = () => new Dispatcher(new Scheduler<SchedJob>({ profiles, limits: { global: 4, coding: 3, qa: 2 }, preflight: async () => ({ ok: true }) }));
const j = (id: string) => ({ id, class: 'coding' as const });
const settled = async (p: Promise<unknown>) => Promise.race([p.then(() => true), sleep(60).then(() => false)]);

describe('Dispatcher', () => {
  it('pause_stops_starting_new_sessions_but_lets_running_finish', async () => {
    const d = mk();
    const a = await d.acquire(j('a'));
    expect(a.id).toBe('p1');
    d.pause();
    const b = d.acquire(j('b'));
    expect(await settled(b)).toBe(false); // not started while paused
    expect(d.scheduler.activeCount()).toBe(1); // a is untouched
    d.resume();
    expect(await settled(b)).toBe(true);
    expect(d.scheduler.activeCount()).toBe(2);
  });

  it('release_frees_capacity_for_the_next_waiter', async () => {
    const d = mk();
    await d.acquire(j('a'));
    await d.acquire(j('b'));
    const c = d.acquire(j('c'));
    expect(await settled(c)).toBe(false); // profile maxConcurrent is 2
    d.release('a');
    expect(await settled(c)).toBe(true);
  });
});
