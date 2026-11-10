import type { EmployeeState } from '@aico/events';
import type { RosterItem } from '@aico/shared-types';
import { Badge, type Tone } from '../ui/Badge';
import { Button } from '../ui/Button';
import { statusLabel } from './pose';

const TONE: Record<ReturnType<typeof statusLabel>['tone'], Tone> = { ok: 'success', busy: 'info', warn: 'danger', muted: 'neutral' };

const OUTCOME: Record<string, string> = {
  implementation_finished_awaiting_review: 'Last session: implementation finished, awaiting review',
  failed: 'Last session failed',
};

const cap = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="flex gap-3 py-1 text-sm"><dt className="w-20 shrink-0 text-slate-400">{label}</dt><dd className="min-w-0 break-words">{children}</dd></div>;
}

interface Props {
  person: RosterItem;
  state: EmployeeState | undefined;
  /** At least one live snapshot has arrived; before that nothing is known. */
  loaded: boolean;
  onClose: () => void;
  onOpenChat: () => void;
  onOpenTasks: () => void;
}

/**
 * Who this is and what they are truly doing right now. Everything here comes from the roster and the live state:
 * with no session a person is Available, and before the first snapshot nothing is claimed.
 */
export function EmployeePanel({ person, state, loaded, onClose, onOpenChat, onOpenTasks }: Props) {
  const label = statusLabel(state, loaded);
  const showDetail = label.detail && label.detail !== label.text;
  const since = state?.since ? new Date(state.since) : null;
  const sinceText = since && !Number.isNaN(since.getTime()) ? since.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : null;

  return (
    <section aria-label="Employee details" className="flex max-h-full w-80 max-w-[calc(100vw-1rem)] flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-900 text-slate-100 shadow-xl">
      <header className="flex items-start gap-2 border-b border-slate-800 p-4">
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-base font-semibold">{person.name}</h2>
          <p className="truncate text-sm text-slate-400">{person.employee_id} · {person.role}</p>
        </div>
        <button type="button" aria-label="Close panel" onClick={onClose} className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100">✕</button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <Badge tone={TONE[label.tone]}>{label.text}</Badge>
          {label.manual && <Badge tone="warning">Test event</Badge>}
        </div>
        {showDetail && <p className="mb-3 text-sm">{label.detail}</p>}

        <dl>
          <Row label="Department">{cap(person.department_key)}</Row>
          {state?.task_ref && <Row label="Task">{state.task_ref}</Row>}
          {state?.project_key && <Row label="Project">{state.project_key}</Row>}
          {state?.blocker && <Row label="Blocker">{state.blocker}</Row>}
          {sinceText && <Row label="Since">{sinceText}</Row>}
        </dl>

        {state?.last_outcome && (
          <p className="mt-3 rounded-md bg-slate-800 p-2 text-sm">
            {OUTCOME[state.last_outcome] ?? 'Last session finished'}{state.reason ? ` (${state.reason})` : ''}
          </p>
        )}
      </div>

      <footer className="flex gap-2 border-t border-slate-800 p-3">
        <Button variant="primary" size="sm" onClick={onOpenChat} aria-label={`Open chat with ${person.name}`}>Open chat</Button>
        <Button size="sm" onClick={onOpenTasks}>View tasks</Button>
      </footer>
    </section>
  );
}
