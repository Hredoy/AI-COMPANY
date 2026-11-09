import { EVENT_TYPES, type EventType, type OfficeEvent } from './types';

const EMPLOYEE_ID = /^[A-Z]+-\d{3,}$/;

/** Validates an untrusted envelope. Returns null for anything that is not a valid v1 event. */
export function parseEvent(raw: unknown): OfficeEvent | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (r.v !== 1) return null;
  if (typeof r.id !== 'string' || r.id.length === 0 || r.id.length > 100) return null;
  if (typeof r.type !== 'string' || !(EVENT_TYPES as readonly string[]).includes(r.type)) return null;
  if (typeof r.occurred_at !== 'string' || Number.isNaN(Date.parse(r.occurred_at))) return null;
  if (typeof r.employee_id !== 'string' || !EMPLOYEE_ID.test(r.employee_id)) return null;
  if (typeof r.origin !== 'string' || r.origin.length === 0) return null;
  const data = r.data === undefined ? {} : r.data;
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return null;
  return { v: 1, id: r.id, type: r.type as EventType, occurred_at: r.occurred_at, origin: r.origin, employee_id: r.employee_id, data: data as Record<string, unknown> };
}
