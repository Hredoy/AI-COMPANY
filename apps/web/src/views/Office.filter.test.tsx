import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RosterItem } from '@aico/shared-types';

const person = (id: string, name: string, role: string, dept: string): RosterItem => ({ employee_id: id, name, role, department_key: dept, avatar: null, workstation: null, status: 'simulated' });
const roster = [person('BE-001', 'Ada Lovelace', 'Backend Developer', 'engineering'), person('BE-002', 'Linus Torvalds', 'Backend Developer', 'engineering'), person('QA-001', 'Grace Hopper', 'QA Engineer', 'qa')];
const mkState = (id: string, status: string) => ({ employee_id: id, status, activity: 'Implementing login flow', task_ref: null, project_key: null, blocker: null, last_outcome: null, reason: null, origin: 'worker-manager', since: '', last_heartbeat: '', updated_at: '', prev_status: null });
const feedState = { states: { 'BE-001': mkState('BE-001', 'working') }, loaded: true, connection: 'live' };

vi.mock('../office/webgl', () => ({ hasWebGL: () => true }));
vi.mock('../office/useOfficeData', () => ({ useOfficeData: () => ({ layout: { rooms: [] }, roster, error: null }) }));
vi.mock('../office/useOfficeState', () => ({ useOfficeState: () => feedState }));
vi.mock('../office/OfficeCanvas', () => ({
  OfficeCanvas: ({ dimmedIds, selectedId }: { dimmedIds?: Set<string>; selectedId?: string | null }) => (
    <div data-testid="canvas" data-dimmed={[...(dimmedIds ?? [])].sort().join(',')} data-selected={selectedId ?? ''} />
  ),
}));

import { Office } from './Office';

afterEach(() => localStorage.clear());
const search = () => screen.getByRole('searchbox', { name: 'Search people' });
const dimmed = () => screen.getByTestId('canvas').getAttribute('data-dimmed');
const panel = () => screen.queryByRole('region', { name: 'Employee details' });

describe('Office: find people', () => {
  it('dims nobody until a filter is used', () => {
    render(<Office />);
    expect(dimmed()).toBe('');
  });

  it('typing dims everyone who does not match, and clearing brings them back', () => {
    render(<Office />);
    fireEvent.change(search(), { target: { value: 'ada' } });
    expect(dimmed()).toBe('BE-002,QA-001');
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(dimmed()).toBe('');
  });

  it('the status filter uses the true live status', () => {
    render(<Office />);
    fireEvent.change(screen.getByRole('combobox', { name: 'Status' }), { target: { value: 'working' } });
    expect(dimmed()).toBe('BE-002,QA-001');
  });

  it('the department filter dims the other departments', () => {
    render(<Office />);
    fireEvent.change(screen.getByRole('combobox', { name: 'Department' }), { target: { value: 'qa' } });
    expect(dimmed()).toBe('BE-001,BE-002');
  });

  it('Enter selects the first match and opens their panel', () => {
    render(<Office />);
    fireEvent.change(search(), { target: { value: 'backend' } });
    fireEvent.keyDown(search(), { key: 'Enter' });
    expect(screen.getByTestId('canvas')).toHaveAttribute('data-selected', 'BE-001');
    expect(panel()).toHaveTextContent('Ada Lovelace');
  });

  it('Enter with no match does nothing', () => {
    render(<Office />);
    fireEvent.change(search(), { target: { value: 'zzz' } });
    fireEvent.keyDown(search(), { key: 'Enter' });
    expect(panel()).toBeNull();
    expect(screen.getByText('No one matches')).toBeInTheDocument();
  });

  it('Escape in the search box clears it but leaves an open panel alone; Escape elsewhere closes the panel', () => {
    render(<Office />);
    fireEvent.change(search(), { target: { value: 'ada' } });
    fireEvent.keyDown(search(), { key: 'Enter' });
    expect(panel()).not.toBeNull();
    fireEvent.keyDown(search(), { key: 'Escape' });
    expect((search() as HTMLInputElement).value).toBe('');
    expect(panel()).not.toBeNull();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(panel()).toBeNull();
  });
});
