import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RosterItem } from '@aico/shared-types';

const person = (id: string, name: string, slot: number): RosterItem => ({ employee_id: id, name, role: 'Developer', department_key: 'engineering', avatar: null, workstation: { room_key: 'engineering', slot }, status: 'simulated' });
const roster = [person('BE-001', 'Ada Lovelace', 1), person('BE-002', 'Linus Torvalds', 2)];
const layout = { rooms: [{ key: 'engineering', name: 'Engineering Floor', kind: 'work', accent: '#16a34a', department_key: 'engineering', bounds: { x0: -2.6, x1: 5, z0: -3, z1: 4.15 }, workstations: [{ slot: 1, position: { x: -1, z: 0, yaw: 0 }, employee_id: 'u1' }, { slot: 2, position: { x: 1, z: 0, yaw: 0 }, employee_id: 'u2' }] }] };
const mkState = (id: string, status: string) => ({ employee_id: id, status, activity: 'Implementing login flow', task_ref: null, project_key: null, blocker: null, last_outcome: null, reason: null, origin: 'worker-manager', since: '', last_heartbeat: '', updated_at: '', prev_status: null });
const feed = { states: { 'BE-001': mkState('BE-001', 'working') }, loaded: true, connection: 'live' };

vi.mock('../office/webgl', () => ({ hasWebGL: () => true }));
vi.mock('../office/useOfficeData', () => ({ useOfficeData: () => ({ layout, roster, error: null }) }));
vi.mock('../office/useOfficeState', () => ({ useOfficeState: () => feed }));
vi.mock('../office/OfficeCanvas', () => ({ OfficeCanvas: ({ selectedId }: { selectedId?: string | null }) => <div data-testid="canvas" data-selected={selectedId ?? ''} /> }));

import { Office } from './Office';

afterEach(() => localStorage.clear());

describe('Office: minimap', () => {
  it('shows a dot per person with their true live status', () => {
    render(<Office />);
    expect(screen.getByRole('button', { name: 'Ada Lovelace, Working' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Linus Torvalds, Available' })).toBeInTheDocument();
  });

  it('clicking a dot selects the person in the office and opens their panel', () => {
    render(<Office />);
    fireEvent.click(screen.getByRole('button', { name: 'Linus Torvalds, Available' }));
    expect(screen.getByTestId('canvas')).toHaveAttribute('data-selected', 'BE-002');
    expect(screen.getByRole('region', { name: 'Employee details' })).toHaveTextContent('Linus Torvalds');
  });

  it('follows the search: people who do not match are faded on the map too', () => {
    render(<Office />);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search people' }), { target: { value: 'ada' } });
    expect(screen.getByRole('button', { name: 'Linus Torvalds, Available' })).toHaveAttribute('data-dimmed', 'true');
    expect(screen.getByRole('button', { name: 'Ada Lovelace, Working' })).not.toHaveAttribute('data-dimmed');
  });
});
