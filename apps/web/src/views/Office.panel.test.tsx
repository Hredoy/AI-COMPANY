import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RosterItem } from '@aico/shared-types';
import { useApp } from '../store/app';

const person = (id: string, name: string): RosterItem => ({ employee_id: id, name, role: 'Developer', department_key: 'engineering', avatar: null, workstation: null, status: 'simulated' });
const roster = [person('BE-001', 'Ada Lovelace'), person('BE-002', 'Linus Torvalds')];
const feedState = { states: { 'BE-001': { employee_id: 'BE-001', status: 'working', activity: 'Implementing login flow', task_ref: 'ERP-12', project_key: 'ERP', blocker: null, last_outcome: null, reason: null, origin: 'worker-manager', since: '2026-11-10T10:05:00Z', last_heartbeat: '', updated_at: '', prev_status: null } }, loaded: true, connection: 'live' };

vi.mock('../office/webgl', () => ({ hasWebGL: () => true }));
vi.mock('../office/useOfficeData', () => ({ useOfficeData: () => ({ layout: { rooms: [] }, roster, error: null }) }));
vi.mock('../office/useOfficeState', () => ({ useOfficeState: () => feedState }));
vi.mock('../office/OfficeCanvas', () => ({
  OfficeCanvas: ({ selectedId, onSelect }: { selectedId?: string | null; onSelect?: (id: string | null) => void }) => (
    <div data-testid="canvas" data-selected={selectedId ?? ''}>
      <button onClick={() => onSelect?.('BE-001')}>pick Ada</button>
      <button onClick={() => onSelect?.('BE-002')}>pick Linus</button>
      <button onClick={() => onSelect?.('NOBODY-999')}>pick stranger</button>
      <button onClick={() => onSelect?.(null)}>pick floor</button>
    </div>
  ),
}));

import { Office } from './Office';

beforeEach(() => useApp.setState({ view: 'office' }));
afterEach(() => localStorage.clear());

const panel = () => screen.queryByRole('region', { name: 'Employee details' });

describe('Office: select and inspect', () => {
  it('has no panel until someone is clicked', () => {
    render(<Office />);
    expect(panel()).toBeNull();
  });

  it('clicking a person opens their panel with the live activity, and tells the canvas who is selected', () => {
    render(<Office />);
    fireEvent.click(screen.getByText('pick Ada'));
    expect(panel()).toHaveTextContent('Ada Lovelace');
    expect(panel()).toHaveTextContent('Implementing login flow');
    expect(screen.getByTestId('canvas')).toHaveAttribute('data-selected', 'BE-001');
  });

  it('clicking someone else switches the panel', () => {
    render(<Office />);
    fireEvent.click(screen.getByText('pick Ada'));
    fireEvent.click(screen.getByText('pick Linus'));
    expect(panel()).toHaveTextContent('Linus Torvalds');
    expect(panel()).not.toHaveTextContent('Ada Lovelace');
    expect(panel()).toHaveTextContent('Available'); // no live state for him: never shown as busy
  });

  it('the close button, Escape and a click on empty floor all close it', () => {
    render(<Office />);
    fireEvent.click(screen.getByText('pick Ada'));
    fireEvent.click(screen.getByRole('button', { name: 'Close panel' }));
    expect(panel()).toBeNull();
    expect(screen.getByTestId('canvas')).toHaveAttribute('data-selected', '');

    fireEvent.click(screen.getByText('pick Ada'));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(panel()).toBeNull();

    fireEvent.click(screen.getByText('pick Ada'));
    fireEvent.click(screen.getByText('pick floor'));
    expect(panel()).toBeNull();
  });

  it('an id that is not in the roster opens nothing', () => {
    render(<Office />);
    fireEvent.click(screen.getByText('pick stranger'));
    expect(panel()).toBeNull();
  });

  it('Open chat and View tasks switch the page', () => {
    render(<Office />);
    fireEvent.click(screen.getByText('pick Ada'));
    fireEvent.click(screen.getByRole('button', { name: 'Open chat with Ada Lovelace' }));
    expect(useApp.getState().view).toBe('chat');
    useApp.setState({ view: 'office' });
    fireEvent.click(screen.getByRole('button', { name: 'View tasks' }));
    expect(useApp.getState().view).toBe('tasks');
  });
});
