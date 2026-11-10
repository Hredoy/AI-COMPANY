import { useState } from 'react';
import { Badge, type Tone } from '../ui/Badge';
import type { AttentionItem, AttentionKind } from './attention';

const LABEL: Record<AttentionKind, string> = { blocked: 'Blocked', failed: 'Failed', offline: 'Offline' };
const TONE: Record<AttentionKind, Tone> = { blocked: 'danger', failed: 'warning', offline: 'neutral' };

/** A counter that opens a list of the people who need a human to look. Choosing one selects them in the office. */
export function AttentionList({ items, selectedId, onSelect }: { items: AttentionItem[]; selectedId: string | null; onSelect: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  if (items.length === 0) return null;

  return (
    <div className="w-72 max-w-[calc(100vw-1rem)]" onKeyDown={(e) => { if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false); } }}>
      <button
        type="button" aria-expanded={open} aria-label={`Needs attention (${items.length})`} onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-2 rounded-md border border-red-700 bg-slate-900/95 px-3 py-1.5 text-left text-xs font-medium text-slate-100 hover:bg-slate-800"
      >
        <span aria-hidden="true" className="inline-block h-2 w-2 rounded-full bg-[#ef4444]" />
        Needs attention ({items.length})
        <span aria-hidden="true" className="ml-auto text-slate-400">{open ? '▲' : '▼'}</span>
      </button>
      {open && (
        <ul aria-label="People who need attention" className="mt-1 max-h-72 divide-y divide-slate-800 overflow-y-auto rounded-md border border-slate-700 bg-slate-900/95 shadow-lg">
          {items.map((it) => (
            <li key={it.id}>
              <button
                type="button" aria-label={`Select ${it.name}: ${it.detail}`} {...(selectedId === it.id ? { 'aria-current': 'true' as const } : {})}
                onClick={() => { onSelect(it.id); setOpen(false); }}
                className={`flex w-full flex-col gap-1 px-3 py-2 text-left text-xs hover:bg-slate-800 ${selectedId === it.id ? 'bg-slate-800' : ''}`}
              >
                <span className="flex items-center gap-2"><span className="font-medium text-slate-100">{it.name}</span><Badge tone={TONE[it.kind]}>{LABEL[it.kind]}</Badge></span>
                <span className="text-slate-300">{it.detail}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
