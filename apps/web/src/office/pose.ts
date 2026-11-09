import type { EmployeeState, Status } from '@aico/events';

export type Pose = 'idle' | 'type' | 'sit' | 'blocked' | 'meeting' | 'offline';

/**
 * Maps authoritative state to a pose. Only a `working` state ever types; a finished session is plain idle
 * (the platform has no evidence of approval, so nothing may look like "done").
 */
export function poseFor(state?: EmployeeState): Pose {
  switch (state?.status) {
    case 'working': return 'type';
    case 'waiting': return 'sit';
    case 'blocked': return 'blocked';
    case 'in_meeting': return 'meeting';
    case 'offline': return 'offline';
    default: return 'idle';
  }
}

const TEXT: Record<Status, string> = {
  available: 'Available', working: 'Working', waiting: 'Waiting', blocked: 'Blocked', in_meeting: 'In a meeting', offline: 'Offline',
};

export interface StatusLabel {
  text: string;
  detail: string;
  /** True when the state came from a manually injected test event, not a real producer. */
  manual: boolean;
  tone: 'ok' | 'busy' | 'warn' | 'muted';
}

const TONE: Record<Status, StatusLabel['tone']> = { available: 'ok', working: 'busy', waiting: 'busy', blocked: 'warn', in_meeting: 'busy', offline: 'muted' };

/** `loaded` = at least one snapshot has been received; before that nothing is known. */
export function statusLabel(state: EmployeeState | undefined, loaded: boolean): StatusLabel {
  if (!state) {
    return loaded
      ? { text: 'Available', detail: 'No active session', manual: false, tone: 'ok' }
      : { text: 'Unknown', detail: 'Waiting for the live feed', manual: false, tone: 'muted' };
  }
  return { text: TEXT[state.status], detail: state.activity, manual: state.origin === 'manual', tone: TONE[state.status] };
}

/** Highlight for the current speaker. Only meaningful (and only shown) while the employee is in a meeting. */
export function isSpeaking(state?: EmployeeState): boolean {
  return state?.status === 'in_meeting' && state.speaking === true;
}
