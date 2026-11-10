import { describe, expect, it } from 'vitest';
import type { EmployeeState } from '@aico/events';
import type { RosterItem } from '@aico/shared-types';
import { attentionItems } from './attention';

const p = (id: string, name: string): RosterItem => ({ employee_id: id, name, role: 'Developer', department_key: 'engineering', avatar: null, workstation: null, status: 'simulated' });
const roster = [p('BE-001', 'Ada Lovelace'), p('BE-002', 'Linus Torvalds'), p('BE-003', 'Grace Hopper'), p('BE-004', 'Alan Turing'), p('BE-005', 'Ken Thompson')];
const st = (id: string, o: Partial<EmployeeState>): EmployeeState => ({
  employee_id: id, status: 'available', activity: '', task_ref: null, project_key: null, blocker: null, last_outcome: null, reason: null,
  origin: 'worker-manager', since: '', last_heartbeat: '', updated_at: '', prev_status: null, ...o,
});
const run = (states: Record<string, EmployeeState>, loaded = true) => attentionItems(roster, states, loaded);

describe('attentionItems', () => {
  it('says nothing before the first live snapshot (nothing is known)', () => {
    expect(run({ 'BE-001': st('BE-001', { status: 'blocked' }) }, false)).toEqual([]);
  });

  it('nobody needs attention when everyone is working normally or available', () => {
    expect(run({ 'BE-001': st('BE-001', { status: 'working', activity: 'x' }), 'BE-002': st('BE-002', { status: 'in_meeting' }) })).toEqual([]);
  });

  it('a blocked person is listed with what blocks them', () => {
    const r = run({ 'BE-001': st('BE-001', { status: 'blocked', blocker: 'Needs the staging API key' }) });
    expect(r).toEqual([{ id: 'BE-001', name: 'Ada Lovelace', kind: 'blocked', detail: 'Needs the staging API key' }]);
  });

  it('a blocked person with no stated blocker still says blocked', () => {
    expect(run({ 'BE-001': st('BE-001', { status: 'blocked', activity: 'Waiting for review' }) })[0]!.detail).toBe('Waiting for review');
    expect(run({ 'BE-001': st('BE-001', { status: 'blocked' }) })[0]!.detail).toBe('Blocked');
  });

  it('an offline person is listed', () => {
    expect(run({ 'BE-002': st('BE-002', { status: 'offline', activity: 'Lease expired' }) })).toEqual([{ id: 'BE-002', name: 'Linus Torvalds', kind: 'offline', detail: 'Lease expired' }]);
  });

  it('someone whose last session failed and who is now idle is listed with the reason', () => {
    expect(run({ 'BE-003': st('BE-003', { last_outcome: 'failed', reason: 'worktree' }) })).toEqual([{ id: 'BE-003', name: 'Grace Hopper', kind: 'failed', detail: 'Last session failed (worktree)' }]);
    expect(run({ 'BE-003': st('BE-003', { last_outcome: 'failed' }) })[0]!.detail).toBe('Last session failed');
  });

  it('a failed last session does not count while they are already working again', () => {
    expect(run({ 'BE-003': st('BE-003', { status: 'working', last_outcome: 'failed' }) })).toEqual([]);
  });

  it('a finished session awaiting review is not a problem', () => {
    expect(run({ 'BE-003': st('BE-003', { last_outcome: 'implementation_finished_awaiting_review' }) })).toEqual([]);
  });

  it('a person with several reasons appears once, under the most serious', () => {
    const r = run({ 'BE-001': st('BE-001', { status: 'blocked', blocker: 'x', last_outcome: 'failed' }) });
    expect(r).toHaveLength(1);
    expect(r[0]!.kind).toBe('blocked');
  });

  it('most serious first (blocked, then failed, then offline), roster order within a kind', () => {
    const r = run({
      'BE-001': st('BE-001', { status: 'offline' }),
      'BE-002': st('BE-002', { status: 'blocked', blocker: 'b2' }),
      'BE-003': st('BE-003', { last_outcome: 'failed' }),
      'BE-004': st('BE-004', { status: 'blocked', blocker: 'b4' }),
    });
    expect(r.map((x) => `${x.id}:${x.kind}`)).toEqual(['BE-002:blocked', 'BE-004:blocked', 'BE-003:failed', 'BE-001:offline']);
  });
});
