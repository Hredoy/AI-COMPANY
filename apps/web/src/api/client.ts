import type { ApiErrorBody, Attachment, LlmLoginStatus, LlmProfile, LlmTestResult, PullRequestInfo, Finding, FindingSeverity, FindingStage, MemoryKind, MemoryNote, MemoryNoteDetail, MemoryScope, MemoryStatus } from '@aico/shared-types';

export class ApiError extends Error {
  override name = 'ApiError';
  constructor(public code: string, message: string, public status: number, public details?: Record<string, unknown>) {
    super(message);
  }
}

/** First validation message (a string) in an error's details, if any. Other detail shapes (e.g. release_blocked findings) are ignored. */
export const firstDetail = (e: ApiError): string | undefined =>
  e.details ? Object.values(e.details).flat().find((v): v is string => typeof v === 'string') : undefined;

let token: string | null = null;
export const setToken = (t: string | null) => { token = t; };
export const getToken = () => token;

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, {
      method,
      headers: {
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError('network_error', 'Cannot reach the API.', 0);
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const e = (data as ApiErrorBody | null)?.error;
    throw new ApiError(e?.code ?? 'unknown_error', e?.message ?? res.statusText, res.status, e?.details);
  }
  return data as T;
}

export const apiGet = <T>(path: string) => request<T>('GET', path);
export const apiPost = <T>(path: string, body?: unknown) => request<T>('POST', path, body ?? {});
export const apiPatch = <T>(path: string, body?: unknown) => request<T>('PATCH', path, body ?? {});

export interface MemoryFilters { kind?: string; status?: string; project?: string; q?: string; limit?: number }

export function listMemory(f: MemoryFilters = {}) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) if (v !== undefined && v !== '') qs.set(k, String(v));
  const s = qs.toString();
  return apiGet<{ data: MemoryNote[] }>(`/memory${s ? `?${s}` : ''}`);
}
export const getMemory = (id: string) => apiGet<{ data: MemoryNoteDetail }>(`/memory/${encodeURIComponent(id)}`);
export const decideMemory = (id: string, decision: 'approve' | 'reject') => apiPost<{ data: MemoryNote }>(`/memory/${encodeURIComponent(id)}/${decision}`);
export const createMemory = (body: { kind: MemoryKind; title: string; body: string; scope: MemoryScope; project?: string }) => apiPost<{ data: MemoryNote }>('/memory', body);

const tid = (id: string) => encodeURIComponent(id);
export const listFindings = (taskId: string) => apiGet<{ data: Finding[]; blocking: Finding[] }>(`/tasks/${tid(taskId)}/findings`);
export const addFinding = (taskId: string, body: { stage: FindingStage; severity: FindingSeverity; title: string; detail?: string }) => apiPost<{ data: Finding }>(`/tasks/${tid(taskId)}/findings`, body);
export const fixFinding = (id: string) => apiPost<{ data: Finding }>(`/findings/${tid(id)}/fix`);
export const waiveFinding = (id: string, reason: string) => apiPost<{ data: Finding }>(`/findings/${tid(id)}/waive`, { reason });
export interface ReviewResult { reviewer: string; created: number; skipped: number; status: 'ok' | 'failed'; reason: string | null }
export const runReview = (taskId: string) => apiPost<{ data: ReviewResult }>(`/tasks/${tid(taskId)}/review`);
export const advanceTask = (taskId: string, from: string) => apiPost<{ data: unknown }>(`/tasks/${tid(taskId)}/advance`, { from });
export const approveTask = (taskId: string) => apiPost<{ data: unknown }>(`/tasks/${tid(taskId)}/approve`);

// Attachments for tasks and meetings. Uploads are multipart (one file per request); downloads go through the API with the token.
export type AttachmentTarget = 'tasks' | 'meetings';
export const listAttachments = (kind: AttachmentTarget, id: string) => apiGet<{ data: Attachment[] }>(`/${kind}/${tid(id)}/attachments`);
export const deleteAttachment = (id: string) => request<void>('DELETE', `/attachments/${tid(id)}`);

async function failure(res: Response): Promise<ApiError> {
  const data = await res.json().catch(() => null);
  const e = (data as ApiErrorBody | null)?.error;
  return new ApiError(e?.code ?? 'unknown_error', e?.message ?? res.statusText, res.status, e?.details);
}

export async function uploadAttachment(kind: AttachmentTarget, id: string, file: File): Promise<Attachment> {
  const form = new FormData();
  form.append('file', file);
  let res: Response;
  try {
    res = await fetch(`/api/v1/${kind}/${tid(id)}/attachments`, { method: 'POST', headers: { Accept: 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: form });
  } catch {
    throw new ApiError('network_error', 'Cannot reach the API.', 0);
  }
  if (!res.ok) throw await failure(res);
  return ((await res.json()) as { data: Attachment }).data;
}

/** Fetches the file with the sign-in token and hands it to the browser as a download (a bare link would carry no token). */
export async function downloadAttachment(a: Pick<Attachment, 'id' | 'name'>): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`/api/v1/attachments/${tid(a.id)}/download`, { headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
  } catch {
    throw new ApiError('network_error', 'Cannot reach the API.', 0);
  }
  if (!res.ok) throw await failure(res);
  const url = URL.createObjectURL(await res.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = a.name;
  link.hidden = true;
  document.body.appendChild(link); // Firefox needs the link in the page
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000); // revoking in the same tick makes some browsers drop the download
}

// LLMs screen (ceo/admin): connection status of execution profiles, a live test and the vendor sign-in. No secret passes through these calls.
export const listLlms = (refresh = true) => apiGet<{ data: LlmProfile[] }>(`/llms?refresh=${refresh ? 1 : 0}`);
export const testLlm = (id: string) => apiPost<{ data: LlmTestResult }>(`/llms/${tid(id)}/test`);
export const startLlmLogin = (id: string) => apiPost<{ data: { started: true } }>(`/llms/${tid(id)}/login`);
export const llmLoginStatus = (id: string) => apiGet<{ data: LlmLoginStatus }>(`/llms/${tid(id)}/login`);

export const listPullRequests =(taskId: string) => apiGet<{ data: PullRequestInfo[] }>(`/tasks/${tid(taskId)}/pull-requests`);
export const openPullRequest = (taskId: string) => apiPost<{ data: PullRequestInfo }>(`/tasks/${tid(taskId)}/pull-requests`);
export const refreshPullRequest = (id: string) => apiPost<{ data: PullRequestInfo }>(`/pull-requests/${tid(id)}/refresh`);
/** 200 => merged ({data}); 202 => a CEO approval is needed ({error.code: approval_required, data.approval}). */
export const mergePullRequest = (id: string) => apiPost<{ data: PullRequestInfo | { approval: { id: string } }; error?: { code: string } }>(`/pull-requests/${tid(id)}/merge`);
export const decideApproval = (id: string, decision: 'approve' | 'reject') => apiPost<{ data: unknown }>(`/approvals/${tid(id)}/${decision}`);

export interface MemoryGraphNode { id: string; title: string; kind: MemoryKind; scope: MemoryScope; status: MemoryStatus; links: number }
export interface MemoryGraphData { nodes: MemoryGraphNode[]; edges: { from: string; to: string }[]; unresolved: Record<string, string[]> }
export const getMemoryGraph = () => apiGet<MemoryGraphData>('/memory/graph');
