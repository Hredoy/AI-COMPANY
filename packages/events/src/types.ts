export const EVENT_TYPES = [
  'employee.session.started',
  'employee.session.heartbeat',
  'employee.session.waiting',
  'employee.session.completed',
  'employee.session.failed',
  'employee.session.interrupted',
  'employee.session.recovered',
  'employee.task.blocked',
  'employee.task.unblocked',
  'employee.meeting.joined',
  'employee.meeting.left',
  'employee.meeting.turn',
] as const;

export type EventType = (typeof EVENT_TYPES)[number];

export type Status = 'available' | 'working' | 'waiting' | 'blocked' | 'in_meeting' | 'offline';

/** Envelope v1. `employee_id` is the human code (e.g. BE-001), `occurred_at` is ISO-8601. */
export interface OfficeEvent {
  v: 1;
  id: string;
  type: EventType;
  occurred_at: string;
  origin: string;
  employee_id: string;
  data: Record<string, unknown>;
}

export type Outcome = 'implementation_finished_awaiting_review' | 'failed';

export interface EmployeeState {
  employee_id: string;
  status: Status;
  activity: string;
  task_ref: string | null;
  project_key: string | null;
  blocker: string | null;
  last_outcome: Outcome | null;
  reason: string | null;
  /** Producer of the event that last changed this state, e.g. "worker-manager" or "manual". */
  origin: string;
  /** When the status last changed. */
  since: string;
  last_heartbeat: string;
  /** Time of the last applied event; used to ignore out-of-order input. */
  updated_at: string;
  /** Status to restore after a meeting. */
  prev_status: Status | null;
  /** True only while this employee holds the floor in a meeting (set by `employee.meeting.turn`). */
  speaking?: boolean;
}
