import type { AuthUser } from '@aico/shared-types';
import { useApp } from '../store/app';
import { cn } from '../ui/cn';
import { Icon } from './icons';
import { groupedNav, roleLabel } from './nav';
import { signOut } from './session';
import { useUi } from './ui-store';

/** Grouped navigation. Collapsed to an icon rail it keeps every control reachable by its name. */
export function Sidebar({ user }: { user: AuthUser }) {
  const view = useApp((s) => s.view);
  const setView = useApp((s) => s.setView);
  const sidebar = useUi((s) => s.sidebar);
  const toggle = useUi((s) => s.toggleSidebar);
  const open = sidebar === 'open';

  return (
    <aside aria-label="Sidebar" className={cn('flex shrink-0 flex-col border-r border-slate-800 bg-slate-900 max-md:w-14', open ? 'w-60' : 'w-14')}>
      <div className={cn('flex h-14 items-center gap-2 border-b border-slate-800 px-3', !open && 'justify-center px-0')}>
        <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-sm font-bold text-white">AI</span>
        {open && <span className="truncate text-sm font-semibold max-md:hidden">Virtual Company</span>}
      </div>

      <nav aria-label="Main" className="min-h-0 flex-1 overflow-y-auto p-2">
        {groupedNav(user.role).map(({ group, items }) => (
          <div key={group} className="mb-3">
            {open && <p className="mb-1 px-2 text-[11px] font-semibold uppercase tracking-wide text-slate-400 max-md:hidden">{group}</p>}
            <ul className="space-y-0.5">
              {items.map((n) => {
                const active = view === n.id;
                return (
                  <li key={n.id}>
                    <button
                      type="button" aria-label={n.label} title={open ? undefined : n.label} {...(active ? { 'aria-current': 'page' as const } : {})} onClick={() => setView(n.id)}
                      className={cn('flex w-full items-center gap-3 rounded-md px-2.5 py-2 text-sm', open ? '' : 'justify-center px-0', active ? 'bg-indigo-600 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-slate-100')}
                    >
                      <Icon name={n.icon} />
                      {open && <span className="truncate max-md:hidden">{n.label}</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="border-t border-slate-800 p-2">
        {open && (
          <div className="mb-2 min-w-0 px-2 max-md:hidden">
            <p className="truncate text-sm font-medium" title={user.email}>{user.email}</p>
            <p className="text-xs text-slate-400">{roleLabel(user.role)}</p>
          </div>
        )}
        <div className={cn('flex gap-1', open ? 'items-center' : 'flex-col items-center')}>
          <button type="button" aria-label="Sign out" title={open ? undefined : 'Sign out'} onClick={() => void signOut()} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-slate-300 hover:bg-slate-800 hover:text-slate-100">
            <Icon name="logout" />{open && <span className="max-md:hidden">Sign out</span>}
          </button>
          <button
            type="button" aria-label={open ? 'Collapse sidebar' : 'Expand sidebar'} title={open ? undefined : 'Expand sidebar'} aria-expanded={open} onClick={toggle}
            className={cn('rounded-md p-1.5 text-slate-300 hover:bg-slate-800 hover:text-slate-100 max-md:hidden', open && 'ml-auto')}
          >
            <Icon name="panel" />
          </button>
        </div>
      </div>
    </aside>
  );
}
