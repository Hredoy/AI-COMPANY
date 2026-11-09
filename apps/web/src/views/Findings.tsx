import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { Finding, FindingSeverity, FindingStage, TaskStatus, TaskSummary } from '@aico/shared-types';
import { ApiError, firstDetail, addFinding, advanceTask, approveTask, fixFinding, listFindings, runReview, waiveFinding, type ReviewResult } from '../api/client';

const SEVERITIES: FindingSeverity[] = ['critical', 'high', 'medium', 'low', 'info'];
// Severity is always shown as text; critical and high are also bold and boxed so they stand out.
const SEV_STYLE: Record<FindingSeverity, string> = {
  critical: 'bg-red-800 text-red-50 font-bold uppercase ring-1 ring-red-300',
  high: 'bg-orange-800 text-orange-50 font-bold uppercase ring-1 ring-orange-300',
  medium: 'bg-amber-900 text-amber-100',
  low: 'bg-slate-700 text-slate-200',
  info: 'bg-slate-800 text-slate-400',
};
const NEXT: Partial<Record<TaskStatus, TaskStatus>> = { in_review: 'qa', qa: 'security_review', security_review: 'awaiting_approval' };

export const FINDINGS_STATUSES: TaskStatus[] = ['in_review', 'qa', 'security_review', 'awaiting_approval', 'done'];

interface Blocker { id: string; severity: string; title: string; stage?: string }

const message = (e: unknown) => {
  const x = e as ApiError;
  return firstDetail(x) ?? x.message ?? 'Something went wrong.';
};

export function SeverityBadge({ severity }: { severity: FindingSeverity }) {
  return <span data-severity={severity} className={`rounded px-1.5 text-xs ${SEV_STYLE[severity] ?? SEV_STYLE.info}`}>{severity}</span>;
}

/** Findings for one task, the review run and the stage / approval controls. The API enforces roles and the release gate; `role` only hides controls. All text is rendered as text. */
export function FindingsPanel({ task, role, onChanged }: { task: TaskSummary; role: string; onChanged?: () => void }) {
  const isCeo = role === 'ceo';
  const isManager = ['ceo', 'admin', 'manager'].includes(role);
  const [findings, setFindings] = useState<Finding[]>([]);
  const [blocking, setBlocking] = useState<Finding[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [blocked, setBlocked] = useState<{ message: string; findings: Blocker[] } | null>(null);
  const [review, setReview] = useState<ReviewResult | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const seq = useRef(0);

  // Only the latest list request may update the screen.
  const load = useCallback(async () => {
    const n = ++seq.current;
    try {
      const r = await listFindings(task.id);
      if (n !== seq.current) return;
      setFindings(r.data);
      setBlocking(r.blocking);
      setLoaded(true);
      setError((cur) => (cur?.startsWith('Could not load findings') ? null : cur));
    } catch (e) {
      if (n === seq.current) setError(`Could not load findings: ${message(e)}`);
    }
  }, [task.id]);
  useEffect(() => { void load(); }, [load, task.status]);
  useEffect(() => { setReview(null); setBlocked(null); }, [task.status]);

  // Runs one action at a time; a second click while one is in flight is ignored.
  async function run(fn: () => Promise<void>, opts: { moved?: boolean } = {}): Promise<boolean> {
    if (busyRef.current) return false;
    let ok = false;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    setBlocked(null);
    try {
      await fn();
      ok = true;
      if (opts.moved) onChanged?.();
    } catch (e) {
      const x = e as ApiError;
      const list = x.details?.findings;
      if (x.code === 'release_blocked' && Array.isArray(list)) setBlocked({ message: x.message, findings: list as Blocker[] });
      else setError(message(e));
    } finally {
      await load();
      busyRef.current = false;
      setBusy(false);
    }
    return ok;
  }

  const next = NEXT[task.status];
  const canReview = isManager && (task.status === 'qa' || task.status === 'security_review');

  return (
    <section aria-label="Findings" className="rounded border border-slate-800 p-2 text-sm">
      <h3 className="font-semibold">Findings {loaded && <span className="text-xs text-slate-400">({blocking.filter((f) => f.severity === 'critical').length} critical, {blocking.filter((f) => f.severity === 'high').length} high open)</span>}</h3>
      {error && <p role="alert" className="py-1 text-red-400">{error}</p>}
      {blocked && (
        <div role="alert" className="my-1 rounded border border-red-500 p-2 text-red-200">
          <p>{blocked.message || 'Release blocked by open Critical/High findings.'}</p>
          <ul aria-label="Blocking findings" className="list-disc pl-5">
            {blocked.findings.map((f) => <li key={f.id}><span className="font-semibold">{f.severity}</span>: {f.title}{f.stage ? ` (${f.stage})` : ''}</li>)}
          </ul>
        </div>
      )}
      {review && (
        review.status === 'failed'
          ? <p role="status" className="my-1 text-red-300">Review by {review.reviewer} failed: {review.reason ?? 'unknown reason'}. No findings were stored.</p>
          : <p role="status" className="my-1 text-emerald-300">Review by {review.reviewer} finished: {review.created} new finding(s), {review.skipped} skipped as duplicates.</p>
      )}
      {blocking.length > 0 && <p className="text-red-300">{blocking.length} open Critical/High finding(s) block the next step.</p>}
      <ul aria-label="Finding list" className="mt-1 space-y-1">
        {loaded && findings.length === 0 && <li className="text-slate-400">No findings.</li>}
        {findings.map((f) => (
          <FindingRow
            key={f.id} f={f} isManager={isManager} isCeo={isCeo} busy={busy}
            onFix={() => void run(async () => { await fixFinding(f.id); })}
            onWaive={(reason) => void run(async () => { await waiveFinding(f.id, reason); })}
          />
        ))}
      </ul>
      {isManager && (
        <div className="mt-2 flex flex-wrap gap-2">
          {canReview && <button disabled={busy} onClick={() => void run(async () => { setReview(null); setReview((await runReview(task.id)).data); })} className="rounded bg-slate-700 px-2 py-0.5 disabled:opacity-40">Run review</button>}
          {next && <button disabled={busy} onClick={() => void run(async () => { await advanceTask(task.id, task.status); }, { moved: true })} className="rounded bg-indigo-600 px-2 py-0.5 disabled:opacity-40">Advance to {next}</button>}
        </div>
      )}
      {isCeo && task.status === 'awaiting_approval' && (
        <button disabled={busy} onClick={() => void run(async () => { await approveTask(task.id); }, { moved: true })} className="mt-2 rounded bg-emerald-700 px-2 py-0.5 disabled:opacity-40">Approve — mark done</button>
      )}
      {isManager && <AddForm busy={busy} onAdd={(b) => run(async () => { await addFinding(task.id, b); })} />}
    </section>
  );
}

function FindingRow({ f, isManager, isCeo, busy, onFix, onWaive }: { f: Finding; isManager: boolean; isCeo: boolean; busy: boolean; onFix: () => void; onWaive: (reason: string) => void }) {
  const [reason, setReason] = useState('');
  return (
    <li className="rounded bg-slate-900 p-1">
      <div className="flex flex-wrap items-center gap-2">
        <SeverityBadge severity={f.severity} />
        <span>{f.title}</span>
        <span className="text-xs text-slate-400">{f.stage} · {f.status} · {f.source}{f.reported_by ? ` · ${f.reported_by}` : ''}</span>
      </div>
      {f.detail && <p className="whitespace-pre-wrap text-xs text-slate-300">{f.detail}</p>}
      {f.status === 'fixed' && f.fixed_by && <p className="text-xs text-slate-400">fixed by {f.fixed_by.slice(0, 8)}</p>}
      {f.status === 'waived' && <p className="text-xs text-slate-400">Waived: {f.waive_reason}</p>}
      {f.status === 'open' && isManager && (
        <div className="mt-1 flex flex-wrap items-center gap-1">
          <button disabled={busy} onClick={onFix} className="rounded bg-slate-700 px-2 py-0.5 text-xs disabled:opacity-40">Mark fixed</button>
          {isCeo && (
            <>
              <input aria-label={`Waive reason for ${f.title}`} placeholder="Reason (required)" maxLength={500} className="rounded bg-slate-800 p-1 text-xs" value={reason} onChange={(e) => setReason(e.target.value)} />
              <button disabled={busy || !reason.trim()} onClick={() => onWaive(reason.trim())} className="rounded bg-amber-700 px-2 py-0.5 text-xs disabled:opacity-40">Waive</button>
            </>
          )}
        </div>
      )}
    </li>
  );
}

function AddForm({ busy, onAdd }: { busy: boolean; onAdd: (b: { stage: FindingStage; severity: FindingSeverity; title: string; detail?: string }) => Promise<boolean> }) {
  const [stage, setStage] = useState<FindingStage>('qa');
  const [severity, setSeverity] = useState<FindingSeverity>('medium');
  const [title, setTitle] = useState('');
  const [detail, setDetail] = useState('');
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    // Keep what was typed unless the add succeeded.
    if (await onAdd({ stage, severity, title: title.trim(), ...(detail.trim() ? { detail: detail.trim() } : {}) })) {
      setTitle('');
      setDetail('');
    }
  }
  return (
    <form onSubmit={(e) => void submit(e)} className="mt-2 space-y-1 rounded border border-slate-800 p-2">
      <label className="block">Finding title <input className="ml-1 w-64 rounded bg-slate-800 p-1" maxLength={160} value={title} onChange={(e) => setTitle(e.target.value)} /></label>
      <label className="block">Finding detail <input className="ml-1 w-64 rounded bg-slate-800 p-1" maxLength={2000} value={detail} onChange={(e) => setDetail(e.target.value)} /></label>
      <label>Stage <select className="rounded bg-slate-800 p-1" value={stage} onChange={(e) => setStage(e.target.value as FindingStage)}><option value="qa">qa</option><option value="security">security</option></select></label>
      <label className="ml-2">Severity <select className="rounded bg-slate-800 p-1" value={severity} onChange={(e) => setSeverity(e.target.value as FindingSeverity)}>{SEVERITIES.map((s) => <option key={s} value={s}>{s}</option>)}</select></label>
      <div><button disabled={busy} className="rounded bg-indigo-600 px-3 py-0.5 disabled:opacity-40">Add finding</button></div>
    </form>
  );
}
