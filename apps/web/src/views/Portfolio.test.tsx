import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProjectSummary } from '@aico/shared-types';
import { CreateProjectForm, Portfolio } from './Portfolio';

afterEach(() => vi.unstubAllGlobals());

const project = (over: Partial<ProjectSummary> = {}): ProjectSummary => ({
  id: 'p1', key: 'ERP', name: 'SaaS ERP', status: 'active', priority: 2, deadline: '2027-03-01',
  budget: { limit_cents: 100000, spent_cents: 50000, alert_threshold_pct: 80, pause_on_exceed: true }, depends_on: [], ...over,
});

describe('Portfolio', () => {
  it('shows an empty state for no projects', () => {
    render(<Portfolio projects={[]} />);
    expect(screen.getByText(/no projects yet/i)).toBeInTheDocument();
    expect(screen.queryByRole('row', { name: /ERP/ })).toBeNull();
  });

  it('renders budget usage percent computed from the data', () => {
    render(<Portfolio projects={[project()]} />);
    expect(screen.getByText('50%')).toBeInTheDocument();
    expect(screen.getByText(/\$500\.00 \/ \$1,000\.00/)).toBeInTheDocument();
  });

  it('flags projects at or over budget', () => {
    render(<Portfolio projects={[project({ budget: { limit_cents: 1000, spent_cents: 1000, alert_threshold_pct: 80, pause_on_exceed: true } })]} />);
    expect(screen.getByText(/over budget/i)).toBeInTheDocument();
  });

  it('says so when a project has no budget instead of inventing numbers', () => {
    render(<Portfolio projects={[project({ budget: null })]} />);
    expect(screen.getByText(/no budget set/i)).toBeInTheDocument();
  });

  it('lists dependencies by project key', () => {
    render(<Portfolio projects={[project({ depends_on: ['AUTH', 'BILL'] })]} />);
    expect(screen.getByText(/AUTH, BILL/)).toBeInTheDocument();
  });
});

describe('CreateProjectForm', () => {
  it('shows the server validation error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(
      JSON.stringify({ error: { code: 'validation_failed', message: 'The given data was invalid.', details: { key: ['The key has already been taken.'] } } }),
      { status: 422 },
    )));
    render(<CreateProjectForm onCreated={() => {}} />);
    fireEvent.change(screen.getByLabelText(/key/i), { target: { value: 'ERP' } });
    fireEvent.change(screen.getByLabelText(/name/i), { target: { value: 'SaaS ERP' } });
    fireEvent.click(screen.getByRole('button', { name: /create project/i }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/already been taken/i));
  });
});
