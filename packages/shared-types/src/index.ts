export type Role = 'ceo' | 'admin' | 'manager' | 'viewer';

export interface ApiErrorBody {
  error: { code: string; message: string; details?: Record<string, string[]> };
}

export interface HealthStatus {
  status: 'ok' | 'degraded';
  checks: { database: boolean; redis: boolean };
  version: string;
}

export interface AuthUser { id: string; name: string; email: string; role: Role }

export type HairStyle = 'short' | 'long' | 'pony' | 'bun' | 'bald';

/** Appearance parameters only. Colours are 24-bit RGB integers. */
export interface AvatarParams {
  skin: number;
  hair: number;
  hairStyle: HairStyle;
  shirt: number;
  tie: number;
  pants: number;
  glasses: boolean;
  headset: boolean;
}

export interface RosterItem {
  employee_id: string;
  name: string;
  role: string;
  department_key: string;
  avatar: AvatarParams | null;
  workstation: { room_key: string; slot: number } | null;
  /** Placeholder until real events exist (Phase 4). Never "working" or "completed". */
  status: 'simulated';
}

export interface Bounds { x0: number; x1: number; z0: number; z1: number }

export interface LayoutWorkstation { slot: number; position: { x: number; z: number; yaw: number }; employee_id: string | null }

export interface LayoutRoom {
  key: string;
  name: string;
  kind: 'work' | 'meeting' | 'executive' | 'server' | 'lobby';
  accent: string;
  bounds: Bounds;
  department_key: string | null;
  workstations: LayoutWorkstation[];
}

export interface OfficeLayout { rooms: LayoutRoom[] }

export interface ProjectBudgetInfo {
  limit_cents: number;
  spent_cents: number;
  alert_threshold_pct: number;
  pause_on_exceed: boolean;
}

export interface ProjectSummary {
  id: string;
  key: string;
  name: string;
  status: 'active' | 'paused' | 'completed' | 'archived';
  priority: number;
  deadline: string | null;
  budget: ProjectBudgetInfo | null;
  depends_on: string[];
}
