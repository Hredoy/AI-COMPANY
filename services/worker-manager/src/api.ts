export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface SessionRow {
  id: string;
  status: string;
  idempotent_replay?: boolean;
  sdk_session_id?: string | null;
  employee_code?: string;
  task_ref?: string;
  worktree_path?: string;
  branch?: string;
  repository_id?: string;
  [k: string]: unknown;
}

export interface StartSpec {
  employee_id: string;
  repository_id: string;
  task_ref: string;
  idempotency_key: string;
  worktree_path: string;
  branch: string;
  budget_cap_cents?: number;
  task_id?: string;
}

export type ToStatus = 'running' | 'waiting' | 'blocked' | 'completed' | 'failed' | 'interrupted' | 'stopped';

export interface ApiClientOptions {
  baseUrl: string;
  key: string;
  /** Extra attempts after the first, for 5xx responses only. */
  retries?: number;
  retryDelayMs?: number;
  fetch?: typeof fetch;
}

/** Client for the Laravel internal API. Retries 5xx only; every 4xx is a decision the caller must see. */
export class ApiClient {
  private retries: number;
  private delay: number;
  private f: typeof fetch;

  constructor(private o: ApiClientOptions) {
    this.retries = o.retries ?? 2;
    this.delay = o.retryDelayMs ?? 200;
    this.f = o.fetch ?? fetch;
  }

  private async call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await this.f(`${this.o.baseUrl}${path}`, {
          method,
          headers: { 'X-Internal-Key': this.o.key, accept: 'application/json', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
      } catch (e) {
        throw new ApiError(0, 'network', (e as Error).message);
      }
      if (res.status >= 500 && attempt < this.retries) {
        await new Promise((r) => setTimeout(r, this.delay * 2 ** attempt));
        continue;
      }
      const json = (await res.json().catch(() => ({}))) as { data?: T; error?: { code?: string; message?: string } };
      if (!res.ok) throw new ApiError(res.status, json.error?.code ?? `http_${res.status}`, json.error?.message ?? `HTTP ${res.status}`);
      return json.data as T;
    }
  }

  getRepository(id: string) {
    return this.call<Record<string, unknown>>('GET', `/internal/repositories/${id}`);
  }

  startSession(spec: StartSpec) {
    return this.call<SessionRow>('POST', '/internal/sessions', spec);
  }

  transition(id: string, to: ToStatus, o: { reason?: string; sdkSessionId?: string } = {}) {
    return this.call<SessionRow>('POST', `/internal/sessions/${id}/transition`, {
      to, ...(o.reason !== undefined ? { reason: o.reason } : {}), ...(o.sdkSessionId ? { sdk_session_id: o.sdkSessionId } : {}),
    });
  }

  heartbeat(id: string) {
    return this.call<{ lease_expires_at: string }>('POST', `/internal/sessions/${id}/heartbeat`, {});
  }

  cost(id: string, cents: number, key: string) {
    return this.call<{ can_continue: boolean }>('POST', `/internal/sessions/${id}/cost`, { cents, key });
  }

  logs(id: string, lines: Array<{ level?: string; message: string }>) {
    return this.call<{ accepted: number }>('POST', `/internal/sessions/${id}/logs`, { lines });
  }

  recovery(id: string, action: 'resume' | 'restart' | 'reassign' | 'fail', reason?: string, details?: Record<string, unknown>) {
    return this.call<{ id: string }>('POST', `/internal/sessions/${id}/recovery`, { action, ...(reason ? { reason } : {}), ...(details ? { details } : {}) });
  }

  expireLeases() {
    return this.call<{ expired: string[] }>('POST', '/internal/sessions/expire-leases', {});
  }

  /** Cancels meetings nobody has touched for a long time so employees do not stay "in a meeting" forever. */
  expireStaleMeetings() {
    return this.call<{ expired: string[] }>('POST', '/internal/meetings/expire-stale', {});
  }

  listSessions(statuses: string[]) {
    return this.call<SessionRow[]>('GET', `/internal/sessions?status=${encodeURIComponent(statuses.join(','))}`);
  }
}
