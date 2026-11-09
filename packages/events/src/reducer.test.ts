import { describe, expect, it } from 'vitest';
import { reduce } from './reducer';
import { parseEvent } from './parse';
import type { EmployeeState, OfficeEvent } from './types';

let n = 0;
const ev = (type: string, at: string, data: Record<string, unknown> = {}, employee_id = 'BE-001'): OfficeEvent =>
  ({ v: 1, id: `e${++n}`, type, occurred_at: at, origin: 'worker-manager', employee_id, data }) as OfficeEvent;

const T = (s: number) => new Date(Date.UTC(2026, 10, 9, 12, 0, s)).toISOString();

describe('reduce', () => {
  it('started sets working with task and project', () => {
    const s = reduce(undefined, ev('employee.session.started', T(0), { task_ref: 'ERP-142', project_key: 'ERP' }))!;
    expect(s).toMatchObject({ employee_id: 'BE-001', status: 'working', task_ref: 'ERP-142', project_key: 'ERP', origin: 'worker-manager' });
    expect(s.activity).toContain('ERP-142');
  });

  it('completed becomes available with a review outcome and never says done', () => {
    const working = reduce(undefined, ev('employee.session.started', T(0), { task_ref: 'ERP-142' }))!;
    const s = reduce(working, ev('employee.session.completed', T(10)))!;
    expect(s.status).toBe('available');
    expect(s.last_outcome).toBe('implementation_finished_awaiting_review');
    expect(s.task_ref).toBeNull();
    expect(JSON.stringify(s).toLowerCase()).not.toMatch(/"(done|approved|completed)"/);
  });

  it('failed becomes available with a failed outcome', () => {
    const w = reduce(undefined, ev('employee.session.started', T(0)))!;
    const s = reduce(w, ev('employee.session.failed', T(5), { reason: 'tests red' }))!;
    expect(s).toMatchObject({ status: 'available', last_outcome: 'failed', reason: 'tests red' });
  });

  it('blocked sets the blocker and unblocked resumes working', () => {
    const w = reduce(undefined, ev('employee.session.started', T(0), { task_ref: 'ERP-1' }))!;
    const b = reduce(w, ev('employee.task.blocked', T(5), { reason: 'needs API key' }))!;
    expect(b).toMatchObject({ status: 'blocked', blocker: 'needs API key' });
    const r = reduce(b, ev('employee.task.unblocked', T(9)))!;
    expect(r).toMatchObject({ status: 'working', blocker: null });
  });

  it('ignores an event older than the current state', () => {
    const w = reduce(undefined, ev('employee.session.started', T(10)))!;
    expect(reduce(w, ev('employee.session.waiting', T(5)))).toBeNull();
  });

  it('heartbeat updates the lease only', () => {
    const w = reduce(undefined, ev('employee.session.started', T(0)))!;
    const h = reduce(w, ev('employee.session.heartbeat', T(30)))!;
    expect(h.status).toBe('working');
    expect(h.last_heartbeat).toBe(T(30));
    expect(h.since).toBe(w.since);
  });

  it('heartbeat does not resurrect an offline employee or create state', () => {
    expect(reduce(undefined, ev('employee.session.heartbeat', T(0)))).toBeNull();
    const off: EmployeeState = { ...reduce(undefined, ev('employee.session.started', T(0)))!, status: 'offline', reason: 'lease_expired' };
    expect(reduce(off, ev('employee.session.heartbeat', T(40)))).toBeNull();
  });

  it('interrupted goes offline and recovered returns to working', () => {
    const w = reduce(undefined, ev('employee.session.started', T(0)))!;
    const o = reduce(w, ev('employee.session.interrupted', T(5)))!;
    expect(o).toMatchObject({ status: 'offline', reason: 'interrupted' });
    expect(reduce(o, ev('employee.session.recovered', T(9)))!.status).toBe('working');
  });

  it('meeting joined/left restores the previous status', () => {
    const w = reduce(undefined, ev('employee.session.started', T(0)))!;
    const m = reduce(w, ev('employee.meeting.joined', T(5), { meeting_id: 'm1' }))!;
    expect(m.status).toBe('in_meeting');
    expect(reduce(m, ev('employee.meeting.left', T(9)))!.status).toBe('working');
  });

  it('a meeting turn names the speaker while staying in the meeting, and clears when the turn ends', () => {
    const w = reduce(undefined, ev('employee.session.started', T(0)))!;
    const m = reduce(w, ev('employee.meeting.joined', T(5), { meeting_id: 'm1', title: 'Sprint plan' }))!;
    const talking = reduce(m, ev('employee.meeting.turn', T(6), { meeting_id: 'm1', title: 'Sprint plan', speaking: true }))!;
    expect(talking).toMatchObject({ status: 'in_meeting', speaking: true, prev_status: 'working' });
    expect(talking.activity).toBe('Speaking in Sprint plan');
    const quiet = reduce(talking, ev('employee.meeting.turn', T(7), { meeting_id: 'm1', speaking: false }))!;
    expect(quiet).toMatchObject({ status: 'in_meeting', speaking: false, activity: 'In a meeting', prev_status: 'working' });
    const left = reduce(talking, ev('employee.meeting.left', T(9)))!;
    expect(left).toMatchObject({ status: 'working', speaking: false });
  });

  it('a turn event from someone who is not in the meeting changes nothing', () => {
    const idle = reduce(undefined, ev('employee.session.started', T(0)))!;
    expect(reduce(idle, ev('employee.meeting.turn', T(1), { speaking: true }))).toBeNull();
    expect(reduce(undefined, ev('employee.meeting.turn', T(1), { speaking: true }))).toBeNull();
    expect(parseEvent({ v: 1, id: 'x', type: 'employee.meeting.turn', occurred_at: T(0), origin: 'api', employee_id: 'BE-001', data: {} })).not.toBeNull();
  });

  it('unknown type returns null', () => {
    expect(reduce(undefined, ev('employee.weird', T(0)))).toBeNull();
  });
});

describe('parseEvent', () => {
  const good = { v: 1, id: 'abc', type: 'employee.session.started', occurred_at: T(0), origin: 'manual', employee_id: 'BE-001', data: { task_ref: 'X-1' } };

  it('accepts a valid envelope', () => {
    expect(parseEvent(good)).toMatchObject({ id: 'abc', employee_id: 'BE-001' });
  });

  it('defaults missing data to an empty object', () => {
    expect(parseEvent({ ...good, data: undefined })?.data).toEqual({});
  });

  it.each([
    ['wrong version', { ...good, v: 2 }],
    ['unknown type', { ...good, type: 'employee.nope' }],
    ['bad employee id', { ...good, employee_id: 'bad id' }],
    ['bad timestamp', { ...good, occurred_at: 'yesterday-ish' }],
    ['missing id', { ...good, id: '' }],
    ['data not an object', { ...good, data: 'x' }],
    ['null', null],
    ['string', 'hello'],
  ])('rejects %s', (_label, raw) => {
    expect(parseEvent(raw)).toBeNull();
  });
});
