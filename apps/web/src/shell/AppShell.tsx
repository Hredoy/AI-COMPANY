import { useEffect, type ReactNode } from 'react';
import type { AuthUser } from '@aico/shared-types';
import { CommandPalette } from './CommandPalette';
import { Header } from './Header';
import { Sidebar } from './Sidebar';
import { useUi } from './ui-store';

/** The application frame: skip link, sidebar, header, the page, toasts. Ctrl/Cmd+K opens the command palette. */
export function AppShell({ user, children }: { user: AuthUser; children: ReactNode }) {
  const setPalette = useUi((s) => s.setPalette);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // The physical K key (works on any keyboard layout); never Shift or Alt combinations, and on a Mac only Cmd (Ctrl+K edits text there).
      const mac = /mac/i.test(navigator.platform ?? '');
      const chord = mac ? e.metaKey : e.ctrlKey || e.metaKey;
      if (chord && !e.shiftKey && !e.altKey && e.code === 'KeyK') {
        e.preventDefault();
        setPalette(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setPalette]);

  return (
    <div className="flex h-full bg-slate-950 text-slate-100">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-indigo-600 focus:px-3 focus:py-2 focus:text-white">Skip to content</a>
      <Sidebar user={user} />
      <div className="flex min-w-0 flex-1 flex-col">
        <Header />
        <main id="main" tabIndex={-1} className="min-h-0 flex-1 overflow-auto outline-none">{children}</main>
      </div>
      <CommandPalette />
    </div>
  );
}
