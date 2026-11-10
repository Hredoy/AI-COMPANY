import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useApp } from '../store/app';
import { cn } from '../ui/cn';
import { Kbd } from '../ui/Kbd';
import { useTheme, type ThemePref } from '../ui/theme';
import { Icon, type AnyIcon } from './icons';
import { groupedNav } from './nav';
import { signOut } from './session';
import { useUi } from './ui-store';

interface Command { id: string; label: string; keywords: string; icon: AnyIcon; run: () => void }

/** Ctrl/Cmd+K: jump to a view, switch theme or sign out. Mounted only while open, so it always starts clean. */
export function CommandPalette() {
  const open = useUi((s) => s.paletteOpen);
  return open ? <PaletteDialog /> : null;
}

function PaletteDialog() {
  const close = () => useUi.getState().setPalette(false);
  const user = useApp((s) => s.user);
  const setView = useApp((s) => s.setView);
  const setPref = useTheme((s) => s.setPref);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);

  // Remember where focus was and give it back on close.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    input.current?.focus();
    return () => {
      // Give focus back; if that element is gone (the command navigated away from it), land on the page itself.
      if (before && before.isConnected && before !== document.body) before.focus();
      else document.getElementById('main')?.focus();
    };
  }, []);

  const commands = useMemo<Command[]>(() => {
    const go: Command[] = groupedNav(user?.role ?? '').flatMap(({ group, items }) =>
      items.map((n) => ({ id: `go-${n.id}`, label: `Go to ${n.label}`, keywords: `${group} ${n.id} open show`, icon: n.icon, run: () => setView(n.id) })));
    const themes: Command[] = (['light', 'dark', 'system'] as ThemePref[]).map((p) => ({
      id: `theme-${p}`, label: `Theme: ${p[0]!.toUpperCase()}${p.slice(1)}`, keywords: 'theme appearance colour color mode switch', icon: p === 'light' ? 'sun' : p === 'dark' ? 'moon' : 'monitor', run: () => setPref(p),
    }));
    return [...go, ...themes, { id: 'sign-out', label: 'Sign out', keywords: 'logout log out exit', icon: 'logout', run: () => void signOut() }];
  }, [user?.role, setView, setPref]);

  const results = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return commands.filter((c) => { const hay = `${c.label} ${c.keywords}`.toLowerCase(); return words.every((w) => hay.includes(w)); });
  }, [commands, query]);

  const current = Math.min(active, Math.max(0, results.length - 1));
  useEffect(() => { (list.current?.children[current] as HTMLElement | undefined)?.scrollIntoView?.({ block: 'nearest' }); }, [current]);

  const run = (c: Command | undefined) => { if (!c) return; close(); c.run(); };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setActive(results.length ? (current + 1) % results.length : 0); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(results.length ? (current - 1 + results.length) % results.length : 0); }
    else if (e.key === 'Enter') { e.preventDefault(); run(results[current]); }
    else if (e.key === 'Tab') e.preventDefault(); // the search box is the only stop: focus never leaves the dialog
  };

  return (
    <div data-testid="palette-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) { e.preventDefault(); close(); } }} className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 p-4 pt-[15vh]">
      <div role="dialog" aria-modal="true" aria-label="Command palette" className="w-full max-w-lg overflow-hidden rounded-xl border border-slate-700 bg-slate-900 shadow-2xl">
        <div className="flex items-center gap-2 border-b border-slate-800 px-3">
          <Icon name="search" className="text-slate-400" />
          <input
            ref={input} role="combobox" aria-expanded="true" aria-controls="palette-list" aria-autocomplete="list" aria-label="Search commands"
            {...(results[current] ? { 'aria-activedescendant': `cmd-${results[current]!.id}` } : {})}
            value={query} onChange={(e) => { setQuery(e.target.value); setActive(0); }} onKeyDown={onKeyDown}
            placeholder="Type a command or the name of a page…" className="h-12 flex-1 bg-transparent text-sm outline-none placeholder:text-slate-500"
          />
          <Kbd>Esc</Kbd>
        </div>
        <ul ref={list} id="palette-list" role="listbox" aria-label="Commands" className="max-h-80 overflow-y-auto p-1">
          {results.map((c, i) => (
            <li
              key={c.id} id={`cmd-${c.id}`} role="option" aria-selected={i === current} onMouseMove={() => setActive(i)} onClick={() => run(c)}
              className={cn('flex cursor-pointer items-center gap-3 rounded-md px-3 py-2 text-sm', i === current ? 'bg-indigo-600 text-white' : 'text-slate-200')}
            >
              <Icon name={c.icon} />{c.label}
            </li>
          ))}
        </ul>
        <p role="status" className={results.length === 0 ? 'p-4 text-center text-sm text-slate-400' : 'sr-only'}>{results.length === 0 ? 'No results' : ''}</p>
      </div>
    </div>
  );
}
