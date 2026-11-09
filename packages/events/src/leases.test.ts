import { describe, expect, it } from 'vitest';
import { expireLeases } from './leases';
import type { EmployeeState, Status } from './types';

const base = (status: Status, hb: string): EmployeeState => ({
  employee_id: 'BE-001', status, activity: 'x', task_ref: null, project_key: null, blocker: null, last_outcome: null, reason: null,
  origin: 'worker-manager', since: hb, last_heartbeat: hb, updated_at: hb, prev_status: null,
});
const t0 = Date.UTC(2026, 10, 9, 12, 0, 0);
const iso = (ms: number) => new Date(ms).toISOString();

describe('expireLeases', () => {
  it('marks working offline after the threshold, not before', () => {
    const states = { 'BE-001': base('working', iso(t0)) };
    expect(expireLeases(states, t0 + 90_000, 90_000)).toEqual([]);
    const changed = expireLeases(states, t0 + 90_001, 90_000);
    expect(changed).toHaveLength(1);
    expect(changed[0]).toMatchObject({ status: 'offline', reason: 'lease_expired' });
  });

  it('expires waiting and blocked too', () => {
    const states = { A: { ...base('waiting', iso(t0)), employee_id: 'A-001' }, B: { ...base('blocked', iso(t0)), employee_id: 'B-001' } };
    expect(expireLeases(states, t0 + 200_000, 90_000).map((s) => s.status)).toEqual(['offline', 'offline']);
  });

  it('never expires available, offline or in_meeting', () => {
    const states = {
      A: { ...base('available', iso(t0)), employee_id: 'A-001' },
      B: { ...base('offline', iso(t0)), employee_id: 'B-001' },
      C: { ...base('in_meeting', iso(t0)), employee_id: 'C-001' },
    };
    expect(expireLeases(states, t0 + 10_000_000, 90_000)).toEqual([]);
  });

  it('keeps the since timestamp of the last real state change as updated_at moves forward', () => {
    const out = expireLeases({ X: base('working', iso(t0)) }, t0 + 120_000, 90_000)[0]!;
    expect(out.updated_at).toBe(iso(t0 + 120_000));
    expect(out.last_heartbeat).toBe(iso(t0));
  });
});
