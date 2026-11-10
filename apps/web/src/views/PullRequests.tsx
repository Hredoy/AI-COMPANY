import { useCallback, useEffect, useRef, useState } from 'react';
import type { PullRequestInfo, TaskStatus, TaskSummary } from '@aico/shared-types';
import { ApiError, decideApproval, firstDetail, listPullRequests, mergePullRequest, openPullRequest, refreshPullRequest } from '../api/client';

export const PR_STATUSES: TaskStatus[] = ['awaiting_approval', 'done'];

interface Blocker { id: string; severity: string; title: string; stage?: string }

const plain = (e: unknown) => {
  const x = e as ApiError;
  return firstDetail(x) ?? x.message ?? 'Something went wrong.';
};

/** Turns an API error into the text shown to the user; release_blocked also carries a short findings list. */
function describe(e: unknown): { text: string; findings?: Blocker[] } {
  const x = e as ApiError;
  switch (x.code) {
    case 'github_unavailable':
      return { text: `GitHub not configured or unavailable. ${x.message ?? ''}`.trim() };
    case 'release_blocked': {
      const list = x.details?.findings;
      return { text: x.message || 'Release blocked by open Critical/High findings.', findings: Array.isArray(list) ? (list as Blocker[]).slice(0, 5) : undefined };
    }
    case 'head_changed':
    case 'base_changed':
      return { text: `The pull request ${x.code === 'head_changed' ? 'head' : 'base'} changed, so the merge approval was voided. A new merge request is needed: press Merge again.` };
    default:
      return { text: plain(e) };
  }
}

/** Pull requests for one task, with open / refresh / merge and the CEO's merge decision. The API enforces roles; `role` only hides controls. All text is rendered as text. */
export function PullRequestsPanel({ task, role, onChanged }: { task: TaskSummary; role: string; onChanged?: () => void }) {
  const canWrite = ['ceo', 'admin', 'manager'].includes(role);
  const isCeo = role === 'ceo';
  const canOpen = canWrite && PR_STATUSES.includes(task.status);
  const [prs, setPrs] = useState<PullRequestInfo[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<{ text: string; findings?: Blocker[] } | null>(null);
  const [waiting, setWaiting] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const seq = useRef(0);

  // Only the latest list request may update the screen.
  const load = useCallback(async () => {
    const n = ++seq.current;
    try {
      const r = await listPullRequests(task.id);
      if (n !== seq.current) return;
      setPrs(r.data);
      setWaiting({}); // the server pending_approval is the truth once refetched
      setLoaded(true);
      setError((cur) => (cur?.text.startsWith('Could not load pull requests') ? null : cur));
    } catch (e) {
      if (n === seq.current) setError({ text: `Could not load pull requests: ${plain(e)}` });
    }
  }, [task.id]);
  useEffect(() => { void load(); }, [load, task.status]);

  // One action at a time; a second click while one is in flight is ignored.
  async function run(fn: () => Promise<void>, opts: { moved?: boolean } = {}) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await fn();
      if (opts.moved) onChanged?.();
    } catch (e) {
      setError(describe(e));
    } finally {
      await load();
      busyRef.current = false;
      setBusy(false);
    }
  }

  const merge = (pr: PullRequestInfo) => run(async () => {
    const r = await mergePullRequest(pr.id);
    const approval = (r.data as { approval?: { id: string } }).approval;
    if (r.error?.code === 'approval_required' || approval) setWaiting((w) => ({ ...w, [pr.id]: approval?.id ?? '' }));
    else onChanged?.();
  });

  return (
    <section aria-label="Pull requests" className="mt-2 rounded border border-slate-800 p-2 text-sm">
      <h3 className="font-semibold">Pull requests</h3>
      {error && (
        <div role="alert" className="py-1 text-red-400">
          <p>{error.text}</p>
          {error.findings && <ul aria-label="Blocking findings" className="list-disc pl-5">{error.findings.map((f) => <li key={f.id}>{f.severity}: {f.title}</li>)}</ul>}
        </div>
      )}
      <ul aria-label="Pull request list" className="mt-1 space-y-1">
        {loaded && prs.length === 0 && <li className="text-slate-400">No pull requests.</li>}
        {prs.map((pr) => {
          const approvalId = pr.pending_approval?.id ?? waiting[pr.id];
          const isWaiting = pr.status === 'open' && (pr.pending_approval !== null || pr.id in waiting);
          return (
            <li key={pr.id} className="rounded bg-slate-900 p-1">
              <div className="flex flex-wrap items-center gap-2">
                {pr.url && pr.number != null
                  ? <a href={pr.url} target="_blank" rel="noopener noreferrer" className="text-indigo-300 underline">#{pr.number}</a>
                  : <span>{pr.number != null ? `#${pr.number}` : 'PR'}</span>}
                <span>{pr.branch} → {pr.base_branch}</span>
                <span data-status={pr.status} className="rounded bg-slate-700 px-1.5 text-xs">{pr.status}</span>
                {pr.source === 'simulated' && <span className="rounded bg-amber-900 px-1.5 text-xs text-amber-100">simulated</span>}
              </div>
              {pr.merge_error && <p className="text-xs text-red-300">Merge error: {pr.merge_error}</p>}
              {isWaiting && (
                <p role="status" className="text-xs text-amber-300">
                  Waiting for CEO approval{approvalId ? ` (request ${approvalId.slice(0, 8)}${pr.pending_approval?.head_sha ? `, commit ${pr.pending_approval.head_sha.slice(0, 7)}` : ''})` : ''}
                </p>
              )}
              <div className="mt-1 flex flex-wrap gap-1">
                {canWrite && pr.status === 'open' && (
                  <>
                    <button disabled={busy} onClick={() => void run(async () => { await refreshPullRequest(pr.id); })} className="rounded bg-slate-700 px-2 py-0.5 text-xs disabled:opacity-40">Refresh</button>
                    <button disabled={busy} onClick={() => void merge(pr)} className="rounded bg-indigo-600 px-2 py-0.5 text-xs disabled:opacity-40">Merge</button>
                  </>
                )}
                {isCeo && pr.pending_approval && (
                  <>
                    <button disabled={busy} onClick={() => void run(async () => { await decideApproval(pr.pending_approval!.id, 'approve'); }, { moved: true })} className="rounded bg-emerald-700 px-2 py-0.5 text-xs disabled:opacity-40">Approve merge</button>
                    <button disabled={busy} onClick={() => void run(async () => { await decideApproval(pr.pending_approval!.id, 'reject'); })} className="rounded bg-red-800 px-2 py-0.5 text-xs disabled:opacity-40">Reject merge</button>
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {canOpen && <button disabled={busy} onClick={() => void run(async () => { await openPullRequest(task.id); })} className="mt-2 rounded bg-indigo-600 px-2 py-0.5 disabled:opacity-40">Open PR</button>}
    </section>
  );
}
