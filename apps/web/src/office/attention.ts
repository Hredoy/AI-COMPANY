import type { EmployeeState } from '@aico/events';
import type { RosterItem } from '@aico/shared-types';

export type AttentionKind = 'blocked' | 'failed' | 'offline';
export interface AttentionItem { id: string; name: string; kind: AttentionKind; detail: string }

const ORDER: Record<AttentionKind, number> = { blocked: 0, failed: 1, offline: 2 };

/**
 * Who needs a human to look: blocked people, people whose last session failed and who are now idle (nothing is
 * handling it), and offline people. Built only from the live state; before the first snapshot nothing is known, so
 * the list is empty. One entry per person, under the most serious reason; most serious first, roster order within a kind.
 */
export function attentionItems(roster: readonly RosterItem[], states: Record<string, EmployeeState>, loaded: boolean): AttentionItem[] {
  if (!loaded) return [];
  const out: AttentionItem[] = [];
  for (const p of roster) {
    const s = states[p.employee_id];
    if (!s) continue;
    if (s.status === 'blocked') out.push({ id: p.employee_id, name: p.name, kind: 'blocked', detail: s.blocker || s.activity || 'Blocked' });
    else if (s.status === 'available' && s.last_outcome === 'failed') out.push({ id: p.employee_id, name: p.name, kind: 'failed', detail: `Last session failed${s.reason ? ` (${s.reason})` : ''}` });
    else if (s.status === 'offline') out.push({ id: p.employee_id, name: p.name, kind: 'offline', detail: s.activity || 'Offline' });
  }
  return out.map((x, i) => ({ x, i })).sort((a, b) => ORDER[a.x.kind] - ORDER[b.x.kind] || a.i - b.i).map(({ x }) => x);
}
