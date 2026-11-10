import { describe, expect, it } from 'vitest';
import type { EmployeeState } from '@aico/events';
import { detailAt, plateFor } from './labels';

const base: EmployeeState = {
  employee_id: 'BE-001', status: 'available', activity: '', task_ref: null, project_key: null, blocker: null,
  last_outcome: null, reason: null, origin: 'worker-manager', since: '', last_heartbeat: '', updated_at: '', prev_status: null,
};
const st = (o: Partial<EmployeeState>): EmployeeState => ({ ...base, ...o });

describe('plateFor', () => {
  it('shows an unknown dot and no bubble before the first snapshot', () => {
    const p = plateFor('Ada Lovelace', 'Backend', undefined, false);
    expect(p.dot).toBe('muted');
    expect(p.bubble).toBeNull();
    expect(p.name).toBe('Ada Lovelace');
    expect(p.role).toBe('Backend');
  });

  it('an available person (with or without state) has an ok dot and no bubble', () => {
    expect(plateFor('A', 'R', undefined, true)).toMatchObject({ dot: 'ok', bubble: null });
    expect(plateFor('A', 'R', st({ status: 'available', activity: 'Implementation finished' }), true)).toMatchObject({ dot: 'ok', bubble: null });
  });

  it('a working person shows the task and the true activity', () => {
    const p = plateFor('A', 'R', st({ status: 'working', activity: 'Implementing login', task_ref: 'T-12' }), true);
    expect(p.dot).toBe('busy');
    expect(p.bubble).toBe('T-12 · Implementing login');
  });

  it('a blocked person shows the blocker text', () => {
    const p = plateFor('A', 'R', st({ status: 'blocked', activity: 'Blocked', blocker: 'Needs API key' }), true);
    expect(p.dot).toBe('warn');
    expect(p.bubble).toContain('Needs API key');
  });

  it('an offline person has a muted dot and no bubble', () => {
    expect(plateFor('A', 'R', st({ status: 'offline', activity: 'Lease expired' }), true)).toMatchObject({ dot: 'muted', bubble: null });
  });

  it('marks a manually injected state as a test', () => {
    const p = plateFor('A', 'R', st({ status: 'working', activity: 'x', origin: 'manual' }), true);
    expect(p.bubble).toContain('(test)');
  });

  it('truncates a long bubble to 60 characters but keeps the full text', () => {
    const long = 'y'.repeat(200);
    const p = plateFor('A', 'R', st({ status: 'working', activity: long }), true);
    expect(p.bubble!.length).toBeLessThanOrEqual(60);
    expect(p.bubble!.endsWith('…')).toBe(true);
    expect(p.full).toContain(long);
  });
});

describe('detailAt', () => {
  it('shows role and bubble up close, bubble at the default zoom, name only far away, then just the dot', () => {
    expect(detailAt(10)).toBe('full');
    expect(detailAt(30)).toBe('bubble'); // default camera is about 30 m from the centre
    expect(detailAt(50)).toBe('name');
    expect(detailAt(80)).toBe('dot');
  });
});