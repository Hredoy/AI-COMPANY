import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { RosterItem } from '@aico/shared-types';
import type { EmployeeState } from '@aico/events';
import { Directory } from './Directory';

const mk = (i: number, dept: string): RosterItem => ({
  employee_id: `${dept.toUpperCase()}-${String(i).padStart(3, '0')}`, name: `Person ${i}`, role: 'Role', department_key: dept,
  avatar: null, workstation: null, status: 'simulated',
});
const st = (id: string, status: EmployeeState['status'], extra: Partial<EmployeeState> = {}): EmployeeState => ({
  employee_id: id, status, activity: 'Working on ERP-1', task_ref: 'ERP-1', project_key: 'ERP', blocker: null, last_outcome: null, reason: null,
  origin: 'worker-manager', since: 't', last_heartbeat: 't', updated_at: 't', prev_status: null, ...extra,
});

describe('Directory', () => {
  it('renders 24 employees grouped by department', () => {
    const roster = [
      ...Array.from({ length: 16 }, (_, i) => mk(i + 1, 'engineering')),
      ...Array.from({ length: 2 }, (_, i) => mk(i + 1, 'design')),
      ...Array.from({ length: 2 }, (_, i) => mk(i + 1, 'devops')),
      ...Array.from({ length: 4 }, (_, i) => mk(i + 1, 'qa')),
    ];
    render(<Directory roster={roster} states={{}} loaded />);
    expect(screen.getAllByRole('listitem')).toHaveLength(24);
    const eng = screen.getByRole('region', { name: /engineering/i });
    expect(within(eng).getAllByRole('listitem')).toHaveLength(16);
    expect(screen.getByRole('region', { name: /^qa/i })).toBeInTheDocument();
  });

  it('shows an empty state when the roster is empty', () => {
    render(<Directory roster={[]} states={{}} loaded />);
    expect(screen.getByText(/no employees yet/i)).toBeInTheDocument();
  });

  it('shows real status from the feed and the task detail', () => {
    render(<Directory roster={[mk(1, 'engineering')]} states={{ 'ENGINEERING-001': st('ENGINEERING-001', 'working') }} loaded />);
    expect(screen.getByText('Working')).toBeInTheDocument();
    expect(screen.getByText(/working on ERP-1/i)).toBeInTheDocument();
  });

  it('shows a blocked employee with the blocker', () => {
    render(<Directory roster={[mk(1, 'engineering')]} states={{ 'ENGINEERING-001': st('ENGINEERING-001', 'blocked', { blocker: 'needs API key', activity: 'Blocked: needs API key' }) }} loaded />);
    expect(screen.getByText('Blocked')).toBeInTheDocument();
    expect(screen.getByText(/needs API key/)).toBeInTheDocument();
  });

  it('missing state shows Available once loaded, never Working', () => {
    render(<Directory roster={[mk(1, 'engineering')]} states={{}} loaded />);
    expect(screen.getByText('Available')).toBeInTheDocument();
    expect(screen.queryByText(/working/i)).toBeNull();
  });

  it('shows Unknown before any feed data has loaded', () => {
    render(<Directory roster={[mk(1, 'engineering')]} states={{}} loaded={false} />);
    expect(screen.getByText('Unknown')).toBeInTheDocument();
  });

  it('badges manual test events', () => {
    render(<Directory roster={[mk(1, 'engineering')]} states={{ 'ENGINEERING-001': st('ENGINEERING-001', 'working', { origin: 'manual' }) }} loaded />);
    expect(screen.getByText(/manual test/i)).toBeInTheDocument();
  });

  it('never claims done, approved or completed for a finished session', () => {
    const s = st('ENGINEERING-001', 'available', { last_outcome: 'implementation_finished_awaiting_review', activity: 'Implementation finished, awaiting review', task_ref: null });
    render(<Directory roster={[mk(1, 'engineering')]} states={{ 'ENGINEERING-001': s }} loaded />);
    expect(screen.getByText(/awaiting review/i)).toBeInTheDocument();
    expect(screen.queryByText(/\b(done|approved|completed)\b/i)).toBeNull();
  });
});
