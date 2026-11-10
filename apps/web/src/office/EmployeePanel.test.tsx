import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { EmployeeState } from '@aico/events';
import type { RosterItem } from '@aico/shared-types';
import { EmployeePanel } from './EmployeePanel';

const person: RosterItem = { employee_id: 'BE-001', name: 'Ada Lovelace', role: 'Backend Developer', department_key: 'engineering', avatar: null, workstation: null, status: 'simulated' };
const base: EmployeeState = {
  employee_id: 'BE-001', status: 'available', activity: '', task_ref: null, project_key: null, blocker: null, last_outcome: null, reason: null,
  origin: 'worker-manager', since: '2026-11-10T10:05:00Z', last_heartbeat: '', updated_at: '', prev_status: null,
};
const st = (o: Partial<EmployeeState>): EmployeeState => ({ ...base, ...o });
const show = (state: EmployeeState | undefined, loaded = true, h: Partial<{ onClose: () => void; onOpenChat: () => void; onOpenTasks: () => void }> = {}) =>
  render(<EmployeePanel person={person} state={state} loaded={loaded} onClose={h.onClose ?? (() => {})} onOpenChat={h.onOpenChat ?? (() => {})} onOpenTasks={h.onOpenTasks ?? (() => {})} />);

describe('EmployeePanel', () => {
  it('shows who the person is', () => {
    show(undefined);
    const panel = screen.getByRole('region', { name: 'Employee details' });
    expect(panel).toHaveTextContent('Ada Lovelace');
    expect(panel).toHaveTextContent('BE-001');
    expect(panel).toHaveTextContent('Backend Developer');
    expect(panel).toHaveTextContent(/engineering/i);
  });

  it('a person with no session is Available and says so, never busy', () => {
    show(undefined);
    expect(screen.getByText('Available')).toBeInTheDocument();
    expect(screen.getByText('No active session')).toBeInTheDocument();
    expect(screen.queryByText(/Working/)).toBeNull();
  });

  it('before the first snapshot nothing is claimed', () => {
    show(undefined, false);
    expect(screen.getByText('Unknown')).toBeInTheDocument();
    expect(screen.getByText('Waiting for the live feed')).toBeInTheDocument();
  });

  it('shows the true activity, task and project of a working person', () => {
    show(st({ status: 'working', activity: 'Implementing login flow', task_ref: 'ERP-12', project_key: 'ERP' }));
    expect(screen.getByText('Working')).toBeInTheDocument();
    expect(screen.getByText('Implementing login flow')).toBeInTheDocument();
    expect(screen.getByText('ERP-12')).toBeInTheDocument();
    expect(screen.getByText('ERP')).toBeInTheDocument();
  });

  it('shows what blocks a blocked person', () => {
    show(st({ status: 'blocked', activity: 'Blocked', blocker: 'Needs the staging API key' }));
    expect(screen.getByText('Blocked')).toBeInTheDocument();
    expect(screen.getByText(/Needs the staging API key/)).toBeInTheDocument();
  });

  it('reports the last session outcome in words', () => {
    show(st({ last_outcome: 'implementation_finished_awaiting_review' }));
    expect(screen.getByText(/implementation finished, awaiting review/i)).toBeInTheDocument();
  });

  it('reports a failed last session with the reason', () => {
    show(st({ last_outcome: 'failed', reason: 'worktree' }));
    expect(screen.getByText(/last session failed/i)).toHaveTextContent('worktree');
  });

  it('tags a manually injected state as a test event', () => {
    show(st({ status: 'working', activity: 'x', origin: 'manual' }));
    expect(screen.getByText('Test event')).toBeInTheDocument();
  });

  it('tells when the current status began, as a time', () => {
    show(st({ status: 'working', activity: 'x', since: '2026-11-10T10:05:00Z' }));
    expect(screen.getByText(/Since/)).toBeInTheDocument();
  });

  it('has a close button and links to Chat and Tasks', () => {
    const onClose = vi.fn(), onOpenChat = vi.fn(), onOpenTasks = vi.fn();
    show(undefined, true, { onClose, onOpenChat, onOpenTasks });
    fireEvent.click(screen.getByRole('button', { name: 'Close panel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open chat with Ada Lovelace' }));
    fireEvent.click(screen.getByRole('button', { name: 'View tasks' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onOpenChat).toHaveBeenCalledTimes(1);
    expect(onOpenTasks).toHaveBeenCalledTimes(1);
  });
});
