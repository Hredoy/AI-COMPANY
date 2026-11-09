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

export type TaskStatus = 'created' | 'planned' | 'assigned' | 'running' | 'blocked' | 'in_review' | 'qa' | 'security_review' | 'awaiting_approval' | 'done' | 'cancelled';

export interface TaskSummary {
  id: string;
  project_id: string;
  project_key: string | null;
  origin: 'api' | 'plane' | string;
  plane_id: string | null;
  title: string;
  description: string | null;
  task_class: 'coding' | 'qa';
  status: TaskStatus;
  priority: number;
  plan: string | null;
  /** Employee code (e.g. BE-001) or null. */
  assignee: string | null;
  assignment_source: 'ceo' | 'manager' | 'auto' | null;
  /** Why the current assignment was made (auto-assign explains itself). */
  assignment_reason: string | null;
  last_failure: string | null;
  /** Open finding counts (only present on the task detail). */
  findings_open?: { critical: number; high: number; total: number };
  created_at: string;
  updated_at: string;
}

export type FindingSeverity = 'critical' | 'high' | 'medium' | 'low' | 'info';
export type FindingStage = 'qa' | 'security';
export type FindingStatus = 'open' | 'fixed' | 'waived';

export interface Finding {
  id: string;
  task_id: string;
  stage: FindingStage;
  severity: FindingSeverity;
  title: string;
  detail: string | null;
  status: FindingStatus;
  source: 'human' | 'model' | 'simulated';
  reported_by: string | null;
  waive_reason: string | null;
  created_at: string;
  fixed_at: string | null;
  waived_at: string | null;
}

/** Where a message came from. `simulated` is a scripted stand-in and is always labelled as such in the UI. */
export type MessageSource = 'human' | 'model' | 'simulated';

export interface ChatMessage {
  id: string;
  seq: number;
  author_type: 'ceo' | 'employee' | 'system';
  author_id: string | null;
  body: string;
  source: MessageSource;
  status: 'ok' | 'failed';
  error: string | null;
  cost_cents: number;
  created_at: string;
}

export interface ConversationSummary { id: string; employee: string; employee_name: string; updated_at: string; preview: string | null }

export interface MeetingParticipantInfo { employee_id: string; name: string; role: string; position: number }

export interface MeetingMessageInfo {
  id: string;
  seq: number;
  kind: 'turn' | 'report';
  round: number | null;
  employee_id: string;
  body: string;
  source: MessageSource;
  status: 'ok' | 'failed';
  error: string | null;
  cost_cents: number;
  created_at: string;
}

export interface ReportActionItem { title: string; task_class: 'coding' | 'qa' }

export interface ReportLesson { title: string; body: string; scope: string }

export interface MeetingReportInfo {
  id: string;
  meeting_id: string;
  status: 'draft' | 'pending_approval' | 'approved' | 'rejected';
  summary: string;
  decisions: string[];
  action_items: ReportActionItem[];
  raw: string | null;
  source: MessageSource;
  decided_by: string | null;
  decided_at: string | null;
  created_task_ids: string[];
  lessons: ReportLesson[];
}

export interface MeetingSummary {
  id: string;
  project_id: string;
  project_key: string | null;
  title: string;
  goal: string;
  rounds: number;
  status: 'planned' | 'running' | 'completed' | 'cancelled';
  current_turn: number;
  total_turns: number;
  last_error: string | null;
  /** Employee code who speaks next (while running). */
  next_speaker: string | null;
  participants: MeetingParticipantInfo[];
  created_at: string;
  started_at: string | null;
  ended_at: string | null;
  messages?: MeetingMessageInfo[];
  report?: MeetingReportInfo | null;
}

export type MemoryKind = 'lesson' | 'decision' | 'outcome';
export type MemoryScope = 'org' | 'project' | 'employee';
export type MemoryStatus = 'unreviewed' | 'proposed' | 'approved' | 'rejected';

export interface MemoryNote {
  id: string;
  kind: MemoryKind;
  scope: MemoryScope;
  scope_id: string | null;
  project_key: string | null;
  status: MemoryStatus;
  title: string;
  body: string;
  confidence: number;
  source_refs: string[];
  created_by: string | null;
  path: string;
  approval_request_id: string | null;
  broken: boolean;
  created_at: string;
}

export interface MemoryUsageInfo {
  subject_type: 'task' | 'meeting_turn';
  subject_id: string;
  employee_id: string;
  created_at: string;
}

export type MemoryNoteDetail = MemoryNote & { usages: MemoryUsageInfo[] };
