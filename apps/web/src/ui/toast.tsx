import { useEffect } from 'react';
import { create } from 'zustand';
import { cn } from './cn';

export type ToastTone = 'info' | 'success' | 'error';
export interface ToastItem { id: number; tone: ToastTone; title: string; body?: string }

const MAX = 4;
const LIFETIME: Record<ToastTone, number> = { info: 5000, success: 5000, error: 9000 };
let next = 1;

interface ToastState {
  items: ToastItem[];
  push: (t: { tone?: ToastTone; title: string; body?: string }) => number;
  dismiss: (id: number) => void;
}

/** Small notifications any view can raise: `useToast.getState().push({ tone: 'success', title: 'Saved' })`. */
export const useToast = create<ToastState>((set) => ({
  items: [],
  push: ({ tone = 'info', title, body }) => {
    const id = next++;
    set((s) => ({ items: [...s.items, { id, tone, title, ...(body ? { body } : {}) }].slice(-MAX) }));
    return id;
  },
  dismiss: (id) => set((s) => ({ items: s.items.filter((t) => t.id !== id) })),
}));

const LOOK: Record<ToastTone, string> = {
  info: 'border-sky-700 bg-slate-900',
  success: 'border-emerald-700 bg-slate-900',
  error: 'border-red-700 bg-slate-900',
};

function Toast({ t }: { t: ToastItem }) {
  const dismiss = useToast((s) => s.dismiss);
  useEffect(() => {
    const timer = setTimeout(() => dismiss(t.id), LIFETIME[t.tone]);
    return () => clearTimeout(timer);
  }, [t.id, t.tone, dismiss]);
  return (
    <div role={t.tone === 'error' ? 'alert' : undefined} className={cn('pointer-events-auto flex w-80 max-w-[calc(100vw-2rem)] items-start gap-3 rounded-lg border p-3 text-sm shadow-lg', LOOK[t.tone])}>
      <div className="min-w-0 flex-1">
        <p className="font-medium">{t.title}</p>
        {t.body && <p className="mt-0.5 text-slate-400">{t.body}</p>}
      </div>
      <button type="button" aria-label="Dismiss" onClick={() => dismiss(t.id)} className="text-slate-400 hover:text-slate-100">✕</button>
    </div>
  );
}

/** Mount once near the root. Messages are announced politely; errors are announced assertively. */
export function Toaster() {
  const items = useToast((s) => s.items);
  return (
    <div data-testid="toasts" aria-live="polite" className="pointer-events-none fixed bottom-4 right-4 z-50 flex flex-col gap-2">
      {items.map((t) => <Toast key={t.id} t={t} />)}
    </div>
  );
}
