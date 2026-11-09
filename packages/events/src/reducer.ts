import type { EmployeeState, OfficeEvent, Status } from './types';

const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v.slice(0, 300) : null);
const ACTIVE: Status[] = ['working', 'waiting', 'blocked', 'in_meeting'];

function fresh(ev: OfficeEvent): EmployeeState {
  return {
    employee_id: ev.employee_id, status: 'available', activity: 'No active session', task_ref: null, project_key: null, blocker: null,
    last_outcome: null, reason: null, origin: ev.origin, since: ev.occurred_at, last_heartbeat: ev.occurred_at, updated_at: ev.occurred_at, prev_status: null,
  };
}

function withStatus(prev: EmployeeState | undefined, ev: OfficeEvent, status: Status, patch: Partial<EmployeeState>): EmployeeState {
  const base = prev ?? fresh(ev);
  return {
    ...base,
    ...patch,
    status,
    origin: ev.origin,
    since: base.status === status && prev ? base.since : ev.occurred_at,
    updated_at: ev.occurred_at,
  };
}

/**
 * Applies one event to an employee's state. Returns null when the event changes nothing
 * (unknown type, out of order, or a heartbeat that must not create or resurrect state).
 */
export function reduce(prev: EmployeeState | undefined, ev: OfficeEvent): EmployeeState | null {
  const at = Date.parse(ev.occurred_at);

  if (ev.type === 'employee.session.heartbeat') {
    if (!prev || !ACTIVE.includes(prev.status)) return null;
    if (at <= Date.parse(prev.last_heartbeat)) return null;
    return { ...prev, last_heartbeat: ev.occurred_at };
  }
  if (prev && at < Date.parse(prev.updated_at)) return null;

  const task = str(ev.data.task_ref);
  const project = str(ev.data.project_key);
  const live = { last_heartbeat: ev.occurred_at };

  switch (ev.type) {
    case 'employee.session.started':
      return withStatus(prev, ev, 'working', {
        ...live, task_ref: task, project_key: project, blocker: null, reason: null, prev_status: null,
        activity: task ? `Working on ${task}` : 'Working',
      });
    case 'employee.session.waiting':
      return withStatus(prev, ev, 'waiting', { ...live, activity: str(ev.data.reason) ?? 'Waiting', reason: str(ev.data.reason) });
    case 'employee.task.blocked': {
      const why = str(ev.data.reason);
      return withStatus(prev, ev, 'blocked', { ...live, blocker: why ?? 'Blocked', activity: why ? `Blocked: ${why}` : 'Blocked' });
    }
    case 'employee.task.unblocked':
      return withStatus(prev, ev, 'working', { ...live, blocker: null, activity: prev?.task_ref ? `Working on ${prev.task_ref}` : 'Working' });
    case 'employee.session.completed':
      return withStatus(prev, ev, 'available', {
        activity: 'Implementation finished, awaiting review', task_ref: null, project_key: null, blocker: null, reason: null,
        last_outcome: 'implementation_finished_awaiting_review', prev_status: null,
      });
    case 'employee.session.failed':
      return withStatus(prev, ev, 'available', {
        activity: 'Last session failed', task_ref: null, project_key: null, blocker: null, reason: str(ev.data.reason), last_outcome: 'failed', prev_status: null,
      });
    case 'employee.session.interrupted':
      return withStatus(prev, ev, 'offline', { activity: 'Session interrupted', reason: 'interrupted', blocker: null });
    case 'employee.session.recovered':
      return withStatus(prev, ev, 'working', {
        ...live, reason: null, blocker: null, activity: prev?.task_ref ? `Working on ${prev.task_ref}` : 'Working',
      });
    case 'employee.meeting.joined':
      return withStatus(prev, ev, 'in_meeting', {
        ...live, activity: 'In a meeting', speaking: false, prev_status: prev && prev.status !== 'in_meeting' ? prev.status : (prev?.prev_status ?? 'available'),
      });
    case 'employee.meeting.turn': {
      // Only someone who is in the meeting can speak in it; anything else is ignored rather than invented.
      if (!prev || prev.status !== 'in_meeting') return null;
      const speaking = ev.data.speaking === true;
      const title = str(ev.data.title);
      return withStatus(prev, ev, 'in_meeting', { ...live, speaking, activity: speaking ? (title ? `Speaking in ${title}` : 'Speaking in a meeting') : 'In a meeting' });
    }
    case 'employee.meeting.left': {
      const back = prev?.prev_status ?? 'available';
      return withStatus(prev, ev, back, { ...live, prev_status: null, speaking: false, activity: back === 'working' && prev?.task_ref ? `Working on ${prev.task_ref}` : back === 'available' ? 'No active session' : (prev?.activity ?? 'Working') });
    }
    default:
      return null;
  }
}
