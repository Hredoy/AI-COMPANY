import { describe, expect, it } from 'vitest';
import type { EmployeeState, Status } from '@aico/events';
import { isSpeaking, poseFor, statusLabel } from './pose';

const st = (status: Status, extra: Partial<EmployeeState> = {}): EmployeeState => ({
  employee_id: 'BE-001', status, activity: 'x', task_ref: null, project_key: null, blocker: null, last_outcome: null, reason: null,
  origin: 'worker-manager', since: 't', last_heartbeat: 't', updated_at: 't', prev_status: null, ...extra,
});

describe('poseFor', () => {
  it('maps each status and unknown state to a pose', () => {
    expect(poseFor(undefined)).toBe('idle');
    expect(poseFor(st('available'))).toBe('idle');
    expect(poseFor(st('working'))).toBe('type');
    expect(poseFor(st('waiting'))).toBe('sit');
    expect(poseFor(st('blocked'))).toBe('blocked');
    expect(poseFor(st('in_meeting'))).toBe('meeting');
    expect(poseFor(st('offline'))).toBe('offline');
  });

  it('only a working state ever produces the typing pose', () => {
    const others: Status[] = ['available', 'waiting', 'blocked', 'in_meeting', 'offline'];
    for (const s of others) expect(poseFor(st(s))).not.toBe('type');
  });

  it('a finished session is idle, never a celebration or done pose', () => {
    const s = st('available', { last_outcome: 'implementation_finished_awaiting_review' });
    expect(poseFor(s)).toBe('idle');
  });
});

describe('statusLabel', () => {
  it('describes each status without ever claiming done, approved or completed', () => {
    const states: EmployeeState[] = [
      st('available', { last_outcome: 'implementation_finished_awaiting_review', activity: 'Implementation finished, awaiting review' }),
      st('available', { last_outcome: 'failed', activity: 'Last session failed' }),
      st('working', { activity: 'Working on ERP-1' }), st('waiting'), st('blocked', { blocker: 'needs key' }), st('in_meeting'), st('offline', { reason: 'lease_expired' }),
    ];
    for (const s of states) {
      const l = statusLabel(s, true);
      expect(`${l.text} ${l.detail}`.toLowerCase()).not.toMatch(/\b(done|approved|completed)\b/);
    }
  });

  it('flags manual test events', () => {
    expect(statusLabel(st('working', { origin: 'manual' }), true).manual).toBe(true);
    expect(statusLabel(st('working'), true).manual).toBe(false);
  });

  it('missing state is available once the feed has loaded, unknown before', () => {
    expect(statusLabel(undefined, true).text).toBe('Available');
    expect(statusLabel(undefined, false).text).toBe('Unknown');
    expect(statusLabel(undefined, true).text).not.toMatch(/working/i);
  });
});

describe('isSpeaking', () => {
  it('is true only for someone in a meeting who holds the floor', () => {
    expect(isSpeaking(st('in_meeting', { speaking: true }))).toBe(true);
    expect(isSpeaking(st('in_meeting', { speaking: false }))).toBe(false);
    expect(isSpeaking(st('in_meeting'))).toBe(false);
    expect(isSpeaking(st('working', { speaking: true }))).toBe(false); // a stale flag outside a meeting never shows
    expect(isSpeaking(undefined)).toBe(false);
  });
});
