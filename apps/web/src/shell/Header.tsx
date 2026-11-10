import { useApp } from '../store/app';
import { Kbd } from '../ui/Kbd';
import { useTheme, type ThemePref } from '../ui/theme';
import { Icon, type AnyIcon } from './icons';
import { titleOf } from './nav';
import { useUi } from './ui-store';

const ORDER: ThemePref[] = ['system', 'light', 'dark'];
const LABEL: Record<ThemePref, string> = { system: 'System', light: 'Light', dark: 'Dark' };
const ICON: Record<ThemePref, AnyIcon> = { system: 'monitor', light: 'sun', dark: 'moon' };

export function Header() {
  const view = useApp((s) => s.view);
  const setPalette = useUi((s) => s.setPalette);
  const pref = useTheme((s) => s.pref);
  const setPref = useTheme((s) => s.setPref);
  const next = ORDER[(ORDER.indexOf(pref) + 1) % ORDER.length]!;
  const mac = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform ?? '');

  return (
    <header className="flex h-14 shrink-0 items-center gap-3 border-b border-slate-800 bg-slate-950 px-4">
      <h1 className="truncate text-lg font-semibold">{titleOf(view)}</h1>
      <div className="ml-auto flex items-center gap-2">
        <button
          type="button" aria-label="Search or jump to" onClick={() => setPalette(true)}
          className="flex items-center gap-2 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-sm text-slate-400 hover:text-slate-100"
        >
          <Icon name="search" />
          <span className="max-sm:hidden">Search or jump to…</span>
          <span className="flex gap-1 max-sm:hidden"><Kbd>{mac ? '⌘' : 'Ctrl'}</Kbd><Kbd>K</Kbd></span>
        </button>
        <button
          type="button" aria-label={`Theme: ${LABEL[pref]}. Switch to ${LABEL[next]}`} onClick={() => setPref(next)}
          className="flex items-center gap-2 rounded-md border border-slate-700 bg-slate-900 p-1.5 text-slate-300 hover:text-slate-100"
        >
          <Icon name={ICON[pref]} />
        </button>
      </div>
    </header>
  );
}
