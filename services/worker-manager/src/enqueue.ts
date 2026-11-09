import { createHash } from 'node:crypto';
import path from 'node:path';
import type { TaskClass } from '@aico/execution-engine';
import type { Job } from './lifecycle.js';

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
  if (b.task_id !== undefined) out.taskId = str('task_id', /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, 36);
  if (b.retry_safe !== undefined) {
    if (typeof b.retry_safe !== 'boolean') throw new ValidationError('retry_safe must be true or false.');
    out.retrySafe = b.retry_safe;
  }
  if (b.model !== undefined) out.model = str('model', /^[\w.:-]+$/, 80);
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
  };
}
