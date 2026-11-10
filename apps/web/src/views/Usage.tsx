import { useCallback, useEffect, useState } from 'react';
import { ApiError, apiGet, firstDetail } from '../api/client';

interface Source { sessions: number; chat: number; meetings: number }
interface Report {
  from: string; to: string; total_cents: number; by_source: Source;
  by_employee: { employee_id: string; name: string; cents: number; by_source: Source }[];
  by_project: { project: string | null; cents: number }[];
  by_day: { date: string; cents: number }[];
}

export const dollars = (cents: number): string => `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const SOURCE_LABEL: Record<keyof Source, string> = { sessions: 'Task sessions', chat: 'Chat', meetings: 'Meetings' };

const message = (e: unknown) => {
  const x = e as ApiError;
  return firstDetail(x) ?? x.message ?? 'Something went wrong.';
};

/** Cost and usage: what the AI work cost over a date range, by person, project and day. */
export function UsageView() {
  const [from, setFrom] = useState(() => isoDay(new Date(Date.now() - 29 * 86400000)));
  const [to, setTo] = useState(() => isoDay(new Date()));
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (qs: string) => {
    try {
      setReport(await apiGet<Report>(`/usage${qs}`));
      setError(null);
    } catch (e) {
      setError(`Could not load usage: ${message(e)}`);
    }
  }, []);
  useEffect(() => { void load(''); }, [load]);

  const max = Math.max(1, ...(report?.by_day ?? []).map((d) => d.cents));

  return (
    <section aria-label="Cost and usage" className="space-y-4 p-4">
      <h2 className="text-lg font-semibold">Cost and usage</h2>
      <form className="flex flex-wrap items-end gap-2 text-sm" onSubmit={(e) => { e.preventDefault(); void load(`?from=${from}&to=${to}`); }}>
        <label>From <input type="date" className="rounded bg-slate-800 p-1" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label>To <input type="date" className="rounded bg-slate-800 p-1" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <button className="rounded bg-indigo-600 px-3 py-1">Show</button>
      </form>
      {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
      {report && (
        <>
          <p className="text-3xl font-semibold">{dollars(report.total_cents)}</p>
          <p className="text-xs text-slate-400">{report.from} to {report.to}. These are the model&apos;s own cost estimates, not a bill. A task session&apos;s whole cost counts on the day it started.</p>
          {report.total_cents === 0 ? (
            <p className="text-sm text-slate-400">Nothing was spent in this range.</p>
          ) : (
            <>
              <dl className="flex flex-wrap gap-6 text-sm">
                {(Object.keys(SOURCE_LABEL) as (keyof Source)[]).map((k) => (
                  <div key={k}><dt className="text-slate-400">{SOURCE_LABEL[k]}</dt><dd className="font-medium">{dollars(report.by_source[k])}</dd></div>
                ))}
              </dl>
              <div className="grid gap-6 md:grid-cols-2">
                <table aria-label="By employee" className="w-full text-sm">
                  <thead><tr className="text-left text-slate-400"><th className="py-1">Employee</th><th className="text-right">Cost</th></tr></thead>
                  <tbody>{report.by_employee.map((e) => <tr key={e.employee_id} className="border-t border-slate-800"><td className="py-1">{e.name} <span className="text-xs text-slate-400">{e.employee_id}</span></td><td className="text-right">{dollars(e.cents)}</td></tr>)}</tbody>
                </table>
                <table aria-label="By project" className="w-full text-sm">
                  <thead><tr className="text-left text-slate-400"><th className="py-1">Project</th><th className="text-right">Cost</th></tr></thead>
                  <tbody>{report.by_project.map((p) => <tr key={p.project ?? ''} className="border-t border-slate-800"><td className="py-1">{p.project ?? 'No project (chat)'}</td><td className="text-right">{dollars(p.cents)}</td></tr>)}</tbody>
                </table>
              </div>
              <table aria-label="By day" className="w-full max-w-xl text-sm">
                <thead><tr className="text-left text-slate-400"><th className="py-1">Day</th><th>Cost</th><th /></tr></thead>
                <tbody>{report.by_day.map((d) => (
                  <tr key={d.date} className="border-t border-slate-800"><td className="py-1">{d.date}</td><td>{dollars(d.cents)}</td>
                    <td className="w-1/2"><div aria-hidden className="h-2 rounded bg-indigo-500" style={{ width: `${Math.max(2, (d.cents / max) * 100)}%` }} /></td></tr>
                ))}</tbody>
              </table>
            </>
          )}
          <p className="text-xs text-slate-400">Which model answered is not recorded yet, so there is no per-model breakdown.</p>
        </>
      )}
    </section>
  );
}
