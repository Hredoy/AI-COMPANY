import { useCallback, useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import type { Attachment } from '@aico/shared-types';
import { ApiError, deleteAttachment, downloadAttachment, listAttachments, uploadAttachment, type AttachmentTarget } from '../api/client';

const messageOf = (e: unknown): string => (e instanceof ApiError ? e.message : (e as Error)?.message || 'Something went wrong.');

export function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${Math.round((bytes / (1024 * 1024)) * 10) / 10} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

/** Uploads files one request each, in order; returns one "name: reason" line per file that was refused. The API decides what is allowed. */
export async function attachAll(kind: AttachmentTarget, id: string, files: readonly File[]): Promise<string[]> {
  const problems: string[] = [];
  for (const f of files) {
    try {
      await uploadAttachment(kind, id, f);
    } catch (e) {
      problems.push(`${f.name}: ${messageOf(e)}`);
    }
  }
  return problems;
}

interface PickerProps {
  files: File[];
  onChange: (files: File[]) => void;
  disabled?: boolean;
  max?: number;
}

/** Choose or drop files. Nothing is uploaded here: the caller does that once the task or meeting exists. */
export function FilePicker({ files, onChange, disabled = false, max = 10 }: PickerProps) {
  const input = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState<string | null>(null);

  const add = (incoming: FileList | File[] | null | undefined) => {
    const list = Array.from(incoming ?? []);
    if (list.length === 0) return;
    const room = max - files.length;
    setNote(list.length > room ? `At most ${max} files.` : null);
    if (room > 0) onChange([...files, ...list.slice(0, room)]);
  };
  const onDrop = (e: DragEvent) => { e.preventDefault(); if (!disabled) add(e.dataTransfer?.files); };

  return (
    <div className="space-y-1">
      <div
        data-testid="drop-zone" onDragOver={(e) => e.preventDefault()} onDrop={onDrop}
        className="flex flex-wrap items-center gap-2 rounded border border-dashed border-slate-600 p-2 text-sm text-slate-300"
      >
        <span>Drop files here or</span>
        <button type="button" disabled={disabled} onClick={() => input.current?.click()} className="rounded bg-slate-700 px-2 py-0.5 text-xs hover:bg-slate-600 disabled:opacity-40">Choose files</button>
        <input
          ref={input} type="file" multiple hidden disabled={disabled} aria-label="Attach files"
          onChange={(e: ChangeEvent<HTMLInputElement>) => { add(e.target.files); e.target.value = ''; }}
        />
      </div>
      {note && <p role="status" className="text-xs text-amber-300">{note}</p>}
      {files.length > 0 && (
        <ul className="flex flex-wrap gap-1">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="flex items-center gap-1 rounded bg-slate-800 px-2 py-0.5 text-xs">
              <span>{f.name}</span><span className="text-slate-400">{formatSize(f.size)}</span>
              <button type="button" aria-label={`Remove ${f.name}`} onClick={() => onChange(files.filter((_, j) => j !== i))} className="text-slate-400 hover:text-red-300">✕</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

interface PanelProps { kind: AttachmentTarget; targetId: string; canAdd: boolean; canRemove: boolean }

/** Files already attached to a task or a meeting: list, download, remove, add more. Rendered as text only. */
export function AttachmentsPanel({ kind, targetId, canAdd, canRemove }: PanelProps) {
  const [items, setItems] = useState<Attachment[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const alive = useRef(true);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const n = ++seq.current;
    try {
      const r = await listAttachments(kind, targetId);
      if (alive.current && n === seq.current) { setItems(r.data); setError(null); }
    } catch (e) {
      if (alive.current && n === seq.current) setError(messageOf(e));
    }
  }, [kind, targetId]);

  useEffect(() => {
    alive.current = true;
    // A different task or meeting: never keep showing (or offering to remove) the previous one's files.
    setItems(null); setError(null); setProblems([]); setBusy(false); setRemoving(null);
    void load();
    return () => { alive.current = false; };
  }, [load]);

  const upload = async (files: File[]) => {
    setBusy(true);
    setProblems([]);
    const p = await attachAll(kind, targetId, files);
    if (!alive.current) return;
    setProblems(p);
    setBusy(false);
    await load();
  };
  const remove = async (a: Attachment) => {
    if (removing) return;
    setRemoving(a.id);
    try { await deleteAttachment(a.id); await load(); } catch (e) { if (alive.current) setError(messageOf(e)); } finally { if (alive.current) setRemoving(null); }
  };
  const download = async (a: Attachment) => {
    try { await downloadAttachment(a); } catch (e) { if (alive.current) setError(messageOf(e)); }
  };

  return (
    <section aria-label="Attachments" className="space-y-2 text-sm">
      <h4 className="font-semibold">Attachments</h4>
      {error && <p role="alert" className="text-red-300">{error}</p>}
      {items && items.length === 0 && <p className="text-slate-400">No files attached.</p>}
      {items && items.length > 0 && (
        <ul className="space-y-1">
          {items.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-2">
              <button type="button" aria-label={`Download ${a.name}`} onClick={() => void download(a)} className="text-indigo-300 underline">{a.name}</button>
              <span className="text-xs text-slate-400">{`${formatSize(a.bytes)} · ${a.kind}`}</span>
              {canRemove && <button type="button" aria-label={`Remove ${a.name}`} onClick={() => void remove(a)} disabled={removing !== null} className="text-xs text-slate-400 hover:text-red-300">Remove</button>}
            </li>
          ))}
        </ul>
      )}
      {problems.length > 0 && (
        <ul role="alert" className="space-y-0.5 text-red-300">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
      )}
      {canAdd && (
        <>
          <FilePicker files={[]} onChange={(f) => void upload(f)} disabled={busy} />
          {busy && <p className="text-xs text-slate-400">Uploading…</p>}
        </>
      )}
    </section>
  );
}
