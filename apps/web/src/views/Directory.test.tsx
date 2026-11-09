import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { RosterItem } from '@aico/shared-types';
import { Directory } from './Directory';

const mk = (i: number, dept: string): RosterItem => ({
  employee_id: `${dept.toUpperCase()}-${String(i).padStart(3, '0')}`, name: `Person ${i}`, role: 'Role', department_key: dept,
  avatar: null, workstation: null, status: 'simulated',
});

describe('Directory', () => {
  it('renders 24 employees grouped by department', () => {
    const roster = [
      ...Array.from({ length: 16 }, (_, i) => mk(i + 1, 'engineering')),
      ...Array.from({ length: 2 }, (_, i) => mk(i + 1, 'design')),
      ...Array.from({ length: 2 }, (_, i) => mk(i + 1, 'devops')),
      ...Array.from({ length: 4 }, (_, i) => mk(i + 1, 'qa')),
    ];
    render(<Directory roster={roster} />);
    expect(screen.getAllByRole('listitem')).toHaveLength(24);
    const eng = screen.getByRole('region', { name: /engineering/i });
    expect(within(eng).getAllByRole('listitem')).toHaveLength(16);
    expect(screen.getByRole('region', { name: /^qa/i })).toBeInTheDocument();
  });

  it('shows an empty state when the roster is empty', () => {
    render(<Directory roster={[]} />);
    expect(screen.getByText(/no employees yet/i)).toBeInTheDocument();
  });

  it('labels status as simulated, never working or completed', () => {
    render(<Directory roster={[mk(1, 'engineering')]} />);
    expect(screen.getByText(/simulated/i)).toBeInTheDocument();
    expect(screen.queryByText(/working|completed/i)).toBeNull();
  });
});
