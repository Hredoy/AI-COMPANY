import type { EmployeeState } from '@aico/events';
import { statusLabel, type StatusLabel } from './pose';

export interface PlateInfo {
  name: string;
  role: string;
  dot: StatusLabel['tone'];
  /** What the person is truly doing right now, or null when there is nothing to say. */
  bubble: string | null;
  /** Untruncated bubble text (for a tooltip). */
  full: string;
}

const MAX_BUBBLE = 60;

/**
 * Nameplate content. The bubble comes only from live state: nothing before the first snapshot, nothing for an
 * available or offline person, so no one looks busy without evidence.
 */
export function plateFor(name: string, role: string, state: EmployeeState | undefined, loaded: boolean): PlateInfo {
  const label = statusLabel(state, loaded);
  const showsActivity = state && (state.status === 'working' || state.status === 'waiting' || state.status === 'blocked' || state.status === 'in_meeting');
  let full = '';
  if (state && showsActivity) {
    const text = state.status === 'blocked' && state.blocker ? `${state.activity ? state.activity + ': ' : ''}${state.blocker}` : state.activity;
    full = [state.task_ref, text].filter(Boolean).join(' · ');
    if (full && state.origin === 'manual') full += ' (test)';
  }
  const bubble = full ? (full.length > MAX_BUBBLE ? full.slice(0, MAX_BUBBLE - 1) + '…' : full) : null;
  return { name, role, dot: label.tone, bubble, full };
}

/** How much to draw for a camera distance: full plate, name only, or just the status dot. */
export function detailAt(distance: number): 'full' | 'name' | 'dot' {
  if (distance < 18) return 'full';
  if (distance < 35) return 'name';
  return 'dot';
}
