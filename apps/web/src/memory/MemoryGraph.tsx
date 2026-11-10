import { useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import { ApiError, firstDetail, getMemoryGraph, type MemoryGraphData } from '../api/client';
import { layoutGraph } from './graphLayout';

const W = 640, H = 420;
// Status is never colour alone: rejected is not drawn at all; unreviewed/proposed get a dashed ring, approved a solid one.
const RING: Record<string, string> = { approved: '', proposed: '4 3', unreviewed: '2 3' };

/** The Second Brain link graph: notes as circles, [[wikilinks]] as lines. A plain-text list repeats every connection. */
export function MemoryGraph({ onOpen }: { onOpen: (id: string) => void }) {
  const [data, setData] = useState<MemoryGraphData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    getMemoryGraph().then((r) => { if (live) setData(r); }).catch((e: unknown) => {
      const x = e as ApiError;
      if (live) setError(`Could not load the graph: ${firstDetail(x) ?? x.message ?? 'Something went wrong.'}`);
    });
    return () => { live = false; };
  }, []);

  const pos = useMemo(() => (data ? layoutGraph(data.nodes.map((n) => n.id), data.edges, W, H) : {}), [data]);
  const title = useMemo(() => new Map((data?.nodes ?? []).map((n) => [n.id, n.title])), [data]);
  const out = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const e of data?.edges ?? []) m.set(e.from, [...(m.get(e.from) ?? []), e.to]);
    return m;
  }, [data]);

  if (error) return <p role="alert" className="py-2 text-sm text-red-400">{error}</p>;
  if (!data) return <p className="text-sm text-slate-400">Loading graph...</p>;
  if (data.nodes.length === 0) return <p className="text-sm text-slate-400">No notes to draw yet.</p>;

  const key = (id: string) => (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(id); } };

  return (
    <div>
      <svg role="img" aria-label="Note link graph" viewBox={`0 0 ${W} ${H}`} className="w-full max-w-3xl rounded border border-slate-800 bg-slate-900">
        {data.edges.map((e) => {
          const a = pos[e.from], b = pos[e.to];
          return a && b ? <line key={`${e.from}>${e.to}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="currentColor" className="text-slate-500" strokeWidth={1} /> : null;
        })}
        {data.nodes.map((n) => {
          const p = pos[n.id];
          if (!p) return null;
          const r = 6 + Math.min(n.links, 8) * 1.5;
          return (
            <g key={n.id} data-node={n.id} tabIndex={0} role="button" aria-label={`Open note ${n.title}`} onClick={() => onOpen(n.id)} onKeyDown={key(n.id)} className="cursor-pointer outline-none focus-visible:[&>circle]:stroke-white">
              <circle cx={p.x} cy={p.y} r={r} className="fill-indigo-500" stroke="currentColor" strokeWidth={2} strokeDasharray={RING[n.status] ?? ''} />
              <text x={p.x} y={p.y + r + 11} textAnchor="middle" fontSize={10} className="fill-slate-300">{n.title.length > 22 ? `${n.title.slice(0, 21)}…` : n.title}</text>
            </g>
          );
        })}
      </svg>
      <ul aria-label="Connections" className="mt-3 space-y-1 text-sm">
        {data.nodes.map((n) => {
          const to = out.get(n.id) ?? [];
          const miss = data.unresolved[n.id] ?? [];
          return (
            <li key={n.id}>
              <button onClick={() => onOpen(n.id)} className="rounded bg-slate-800 px-2 py-0.5 hover:bg-slate-700">{n.title}</button>
              <span className="ml-2 text-xs text-slate-400">
                {to.length === 0 && miss.length === 0 && 'no links'}
                {to.length > 0 && <>links to {to.map((id) => title.get(id) ?? id).join(', ')}</>}
                {to.length > 0 && miss.length > 0 && '; '}
                {miss.length > 0 && <>not found: {miss.join(', ')}</>}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
