import { createHash } from 'node:crypto';
import path from 'node:path';
import type { TaskClass } from '@aico/execution-engine';
import type { Job } from './lifecycle.js';
import type { TurnRequest } from './turns.js';
import { SAFE_NAME, type AttachmentFile } from './attachments.js';

export class ValidationError extends Error {}

export interface JobRequest {
  employeeId: string;
  repositoryId: string;
  taskRef: string;
  prompt: string;
  class: TaskClass;
  idempotencyKey: string;
  taskCapCents?: number;
  model?: string;
  retrySafe?: boolean;
  taskId?: string;
  /** Repository facts supplied by the caller (the API), so the worker need not call back. */
  repo?: RepoInfo;
  /** Files to copy into the worktree before the agent starts (paths are checked again when copying). */
  attachments?: AttachmentFile[];
}

export interface RepoInfo {
  id: string;
  local_path: string | null;
  default_branch: string;
  project_key: string;
  project_priority: number;
  project_deadline: string | null;
  project_status: string;
}

export function parseJobRequest(raw: unknown): JobRequest {
  const b = (raw ?? {}) as Record<string, unknown>;
  const str = (k: string, re: RegExp, max: number): string => {
    const v = b[k];
    if (typeof v !== 'string' || v.length === 0 || v.length > max || !re.test(v)) throw new ValidationError(`Invalid or missing "${k}".`);
    return v;
  };
  const cls = b.class;
  if (cls !== 'coding' && cls !== 'qa') throw new ValidationError('class must be "coding" or "qa".');
  const out: JobRequest = {
    employeeId: str('employee_id', /^[A-Z]+-\d{3,}$/, 20),
    repositoryId: str('repository_id', /^[0-9a-f-]{36}$/i, 36),
    taskRef: str('task_ref', /^[^\x00-\x1f]+$/, 120),
    prompt: str('prompt', /[\s\S]/, 20000),
    class: cls,
    idempotencyKey: str('idempotency_key', /^[A-Za-z0-9._-]+$/, 120),
  };
  if (b.task_cap_cents !== undefined) {
    if (!Number.isInteger(b.task_cap_cents) || (b.task_cap_cents as number) < 0) throw new ValidationError('task_cap_cents must be a non-negative integer.');
    out.taskCapCents = b.task_cap_cents as number;
  }
  if (b.repo !== undefined) {
    const r = b.repo as Record<string, unknown> | null;
    const bad = () => new ValidationError('Invalid "repo" facts.');
    if (!r || typeof r !== 'object') throw bad();
    const s = (k: string, max = 500) => { const v = r[k]; if (typeof v !== 'string' || v.length === 0 || v.length > max) throw bad(); return v; };
    const prio = r.project_priority;
    if (!Number.isInteger(prio) || (prio as number) < 1 || (prio as number) > 5) throw bad();
    const dl = r.project_deadline;
    if (dl !== null && dl !== undefined && typeof dl !== 'string') throw bad();
    out.repo = {
      id: out.repositoryId, local_path: s('local_path'), default_branch: s('default_branch', 100), project_key: s('project_key', 12),
      project_priority: prio as number, project_deadline: (dl as string | null | undefined) ?? null, project_status: s('project_status', 12),
    };
  }
  if (b.attachments !== undefined) {
    const list = b.attachments;
    if (!Array.isArray(list) || list.length > 10) throw new ValidationError('attachments must be a list of at most 10 files.');
    out.attachments = list.map((x: unknown) => {
      const f = x as { name?: unknown; path?: unknown; bytes?: unknown } | null;
      const ok = f && typeof f === 'object' && typeof f.name === 'string' && SAFE_NAME.test(f.name) && typeof f.path === 'string' && f.path.length > 0 && f.path.length <= 500
        && Number.isInteger(f.bytes) && (f.bytes as number) >= 0 && (f.bytes as number) <= 25 * 1024 * 1024;
      if (!ok) throw new ValidationError('Invalid attachment entry.');
      return { name: f.name as string, path: f.path as string, bytes: f.bytes as number };
    });
  }
  if (b.task_id !== undefined) out.taskId = str('task_id', /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, 36);
  if (b.retry_safe !== undefined) {
    if (typeof b.retry_safe !== 'boolean') throw new ValidationError('retry_safe must be true or false.');
    out.retrySafe = b.retry_safe;
  }
  if (b.model !== undefined) out.model = str('model', /^[\w.:-]+$/, 80);
  return out;
}

export function parseTurnRequest(raw: unknown): TurnRequest {
  const b = (raw ?? {}) as Record<string, unknown>;
  const bad = (m: string) => new ValidationError(m);
  const code = b.employee_id;
  if (typeof code !== 'string' || !/^[A-Z]+-\d{3,}$/.test(code)) throw bad('Invalid "employee_id".');
  const system = b.system;
  if (typeof system !== 'string' || system.length === 0 || system.length > 20000) throw bad('Invalid "system".');
  if (b.kind !== 'chat' && b.kind !== 'meeting' && b.kind !== 'report') throw bad('kind must be chat, meeting or report.');
  const msgs = b.messages;
  if (!Array.isArray(msgs) || msgs.length < 1 || msgs.length > 40) throw bad('messages must hold 1 to 40 entries.');
  const messages = msgs.map((m: unknown) => {
    const x = m as { role?: unknown; content?: unknown };
    if ((x?.role !== 'user' && x?.role !== 'assistant') || typeof x.content !== 'string' || x.content.length === 0 || x.content.length > 20000) throw bad('Invalid message.');
    return { role: x.role as 'user' | 'assistant', content: x.content };
  });
  if (messages[messages.length - 1]!.role !== 'user') throw bad('The last message must be from the user.');
  const out: TurnRequest = { employeeId: code, system, messages, kind: b.kind };
  if (b.timeout_ms !== undefined) {
    if (!Number.isInteger(b.timeout_ms) || (b.timeout_ms as number) < 1000 || (b.timeout_ms as number) > 300000) throw bad('timeout_ms must be 1000 to 300000.');
    out.timeoutMs = b.timeout_ms as number;
  }
  return out;
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'task';

/** Pure: derives a deterministic worktree path and a valid, unique branch from the idempotency key. */
export function buildJob(req: JobRequest, repo: RepoInfo, cfg: { worktreesRoot: string }, now = Date.now()): Job {
  if (!repo.local_path) throw new ValidationError('Repository has no local_path configured.');
  if (repo.project_status !== 'active') throw new ValidationError(`Project is not active (${repo.project_status}).`);
  const name = `${slug(req.taskRef)}-${createHash('sha1').update(req.idempotencyKey).digest('hex').slice(0, 8)}`;
  return {
    id: req.idempotencyKey,
    idempotencyKey: req.idempotencyKey,
    employeeId: req.employeeId,
    repositoryId: req.repositoryId,
    repoPath: repo.local_path,
    base: repo.default_branch,
    worktreePath: path.join(cfg.worktreesRoot, repo.project_key, name),
    branch: `feature/${name}`,
    taskRef: req.taskRef,
    prompt: req.prompt,
    class: req.class,
    projectPriority: repo.project_priority,
    deadline: repo.project_deadline,
    enqueuedAt: now,
    // Read-only QA may run on a fallback provider; coding changes files, so only when the CEO says it is safe.
    retrySafe: req.retrySafe ?? req.class === 'qa',
    ...(req.taskCapCents !== undefined ? { taskCapCents: req.taskCapCents } : {}),
    ...(req.taskId ? { taskId: req.taskId } : {}),
    ...(req.model ? { model: req.model } : {}),
    ...(req.attachments?.length ? { attachments: req.attachments } : {}),
  };
}
