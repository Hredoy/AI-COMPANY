import type { EmployeeState } from './types';

const LEASED = new Set(['working', 'waiting', 'blocked']);

/** Returns new offline states for leased employees whose last heartbeat is older than `leaseMs`. */
export function expireLeases(states: Record<string, EmployeeState>, nowMs: number, leaseMs: number): EmployeeState[] {
  const changed: EmployeeState[] = [];
  for (const s of Object.values(states)) {
    if (!LEASED.has(s.status)) continue;
    if (nowMs - Date.parse(s.last_heartbeat) > leaseMs) {
      changed.push({
        ...s, status: 'offline', reason: 'lease_expired', activity: 'No heartbeat, session presumed lost',
        since: new Date(nowMs).toISOString(), updated_at: new Date(nowMs).toISOString(),
      });
    }
  }
  return changed;
}
