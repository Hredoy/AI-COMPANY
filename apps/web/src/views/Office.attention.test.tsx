import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RosterItem } from '@aico/shared-types';

const person = (id: string, name: string): RosterItem => ({ employee_id: id, name, role: 'Developer', department_key: 'engineering', avatar: null, workstation: null, status: 'simulated' });
const roster = [person('BE-001', 'Ada Lovelace'), person('BE-002', 'Linus Torvalds'), person('BE-003', 'Grace Hopper')];
const mkState = (id: string, o: Record<string, unknown>) => ({ employee_id: id, status: 'available', activity: '', task_ref: null, project_key: null, blocker: null, last_outcome: null, reason: null, origin: 'worker-manager', since: '', last_heartbeat: '', updated_at: '', prev_status: null, ...o });
const feed = { loaded: true, connection: 'live', states: {
  'BE-001': mkState('BE-001', { status: 'blocked', blocker: 'Needs the staging API key' }),
  'BE-002': mkState('BE-002', { status: 'working', activity: 'Implementing login flow' }),
  'BE-003': mkState('BE-003', { status: 'offline', activity: 'Lease expired' }),
} };

vi.mock('../office/webgl', () => ({ hasWebGL: () => true }));
vi.mock('../office/useOfficeData', () => ({ useOfficeData: () => ({ layout: { rooms: [] }, roster, error: null }) }));
vi.mock('../office/useOfficeState', () => ({ useOfficeState: () => feed }));
vi.mock('../office/OfficeCanvas', () => ({ OfficeCanvas: ({ selectedId }: { selectedId?: string | null }) => <div data-testid="canvas" data-selected={selectedId ?? ''} /> }));

import { Office } from './Office';

afterEach(() => { localStorage.clear(); feed.loaded = true; });

describe('Office: needs attention', () => {
  it('lists the blocked and offline people (not the one who is working)', () => {
    render(<Office />);
    fireEvent.click(screen.getByRole('button', { name: 'Needs attention (2)' }));
    expect(screen.getByRole('button', { name: /Select Ada Lovelace/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Select Grace Hopper/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Select Linus Torvalds/ })).toBeNull();
  });

  it('choosing someone selects them in the office and opens their panel', () => {
    render(<Office />);
    fireEvent.click(screen.getByRole('button', { name: 'Needs attention (2)' }));
    fireEvent.click(screen.getByRole('button', { name: /Select Ada Lovelace/ }));
    expect(screen.getByTestId('canvas')).toHaveAttribute('data-selected', 'BE-001');
    expect(screen.getByRole('region', { name: 'Employee details' })).toHaveTextContent('Needs the staging API key');
  });

  it('shows nothing before the first live snapshot', () => {
    feed.loaded = false;
    render(<Office />);
    expect(screen.queryByRole('button', { name: /Needs attention/ })).toBeNull();
  });
});
