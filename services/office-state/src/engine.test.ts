import { describe, expect, it } from 'vitest';
import { Engine } from './engine';
import { MemoryStore } from './store';
import { mkEvent } from './testutil';

const T = (s: number) => new Date(Date.UTC(2026, 10, 9, 12, 0, s)).toISOString();
const ev = (...a: Parameters<typeof mkEvent>) => mkEvent(...a) as never;

describe('Engine', () => {
  it('apply stores state, bumps seq and notifies once per change', async () => {
    const seen: [string, number][] = [];
    const e = new Engine(new MemoryStore(), (s, seq) => seen.push([s.status, seq]));
    await e.apply(ev('employee.session.started', T(0)));
    await e.apply(ev('employee.session.waiting', T(5)));
    expect(seen).toEqual([['working', 1], ['waiting', 2]]);
  });

  it('ignored events do not notify or bump seq', async () => {
    const seen: number[] = [];
    const e = new Engine(new MemoryStore(), (_s, seq) => seen.push(seq));
    await e.apply(ev('employee.session.started', T(10)));
    expect(await e.apply(ev('employee.session.waiting', T(1)))).toBeNull();
    expect(seen).toEqual([1]);
  });

  it('sweep expires leases and notifies', async () => {
    const seen: string[] = [];
    const e = new Engine(new MemoryStore(), (s) => seen.push(s.status));
    await e.apply(ev('employee.session.started', T(0)));
    const changed = await e.sweep(Date.UTC(2026, 10, 9, 12, 5, 0), 90_000);
    expect(changed.map((s) => s.status)).toEqual(['offline']);
    expect(seen).toEqual(['working', 'offline']);
    expect(await e.sweep(Date.UTC(2026, 10, 9, 12, 6, 0), 90_000)).toEqual([]);
  });

  it('snapshot returns all states with the current seq', async () => {
    const e = new Engine(new MemoryStore());
    await e.apply(ev('employee.session.started', T(0), 'BE-001'));
    await e.apply(ev('employee.session.started', T(1), 'FE-001'));
    const snap = await e.snapshot();
    expect(snap.seq).toBe(2);
    expect(Object.keys(snap.employees).sort()).toEqual(['BE-001', 'FE-001']);
    expect(Number.isNaN(Date.parse(snap.server_time))).toBe(false);
  });

  it('concurrent apply and sweep do not lose updates', async () => {
    const e = new Engine(new MemoryStore());
    await e.apply(ev('employee.session.started', T(0), 'BE-001'));
    await Promise.all([e.sweep(Date.UTC(2026, 10, 9, 13, 0, 0), 1000), e.apply(ev('employee.session.started', T(1), 'FE-001'))]);
    const snap = await e.snapshot();
    expect(snap.employees['FE-001']?.status).toBe('working');
    expect(snap.employees['BE-001']?.status).toBe('offline');
  });
});
