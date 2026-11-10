import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RosterItem } from '@aico/shared-types';

const person = (id: string, name: string, slot: number | null): RosterItem => ({ employee_id: id, name, role: 'Developer', department_key: 'engineering', avatar: null, workstation: slot ? { room_key: 'engineering', slot } : null, status: 'simulated' });
// Ada has no desk (she is on the roster but not placed in the office); Linus has one.
const roster = [person('BE-001', 'Ada Lovelace', null), person('BE-002', 'Linus Torvalds', 1)];
const layout = { rooms: [{ key: 'engineering', name: 'Engineering Floor', kind: 'work', accent: '#16a34a', department_key: 'engineering', bounds: { x0: -2.6, x1: 5, z0: -3, z1: 4.15 }, workstations: [{ slot: 1, position: { x: 1, z: 0, yaw: 0 }, employee_id: 'u2' }] }] };

vi.mock('../office/webgl', () => ({ hasWebGL: () => true }));
vi.mock('../office/useOfficeData', () => ({ useOfficeData: () => ({ layout, roster, error: null }) }));
vi.mock('../office/useOfficeState', () => ({ useOfficeState: () => ({ states: {}, loaded: true, connection: 'live' }) }));
vi.mock('../office/OfficeCanvas', () => ({
  OfficeCanvas: ({ cameraRequest, onSelect }: { cameraRequest?: { kind: string; id?: string; nonce: number } | null; onSelect?: (id: string | null) => void }) => (
    <div data-testid="canvas" data-camera={cameraRequest ? `${cameraRequest.kind}:${cameraRequest.id ?? ''}:${cameraRequest.nonce}` : ''}>
      <button onClick={() => onSelect?.('BE-002')}>pick Linus</button>
      <button onClick={() => onSelect?.('BE-001')}>pick Ada</button>
    </div>
  ),
}));

import { Office } from './Office';

afterEach(() => localStorage.clear());
const cam = () => screen.getByTestId('canvas').getAttribute('data-camera');

describe('Office: camera presets', () => {
  it('sends no camera request until a button is used', () => {
    render(<Office />);
    expect(cam()).toBe('');
  });

  it('Overview asks the canvas to fly back to the whole floor, every time it is pressed', () => {
    render(<Office />);
    fireEvent.click(screen.getByRole('button', { name: 'Overview' }));
    expect(cam()).toBe('overview::1');
    fireEvent.click(screen.getByRole('button', { name: 'Overview' }));
    expect(cam()).toBe('overview::2');
  });

  it('Focus is disabled until someone is selected, then flies to them', () => {
    render(<Office />);
    const focus = screen.getByRole('button', { name: 'Focus on selected' });
    expect(focus).toBeDisabled();
    fireEvent.click(screen.getByText('pick Linus'));
    expect(focus).toBeEnabled();
    fireEvent.click(focus);
    expect(cam()).toBe('focus:BE-002:1');
  });

  it('Focus stays disabled for someone who has no desk in the office, and the panel says why', () => {
    render(<Office />);
    fireEvent.click(screen.getByText('pick Ada'));
    expect(screen.getByRole('button', { name: 'Focus on selected' })).toBeDisabled();
    expect(screen.getByRole('region', { name: 'Employee details' })).toHaveTextContent(/not placed in the office/i);
    fireEvent.click(screen.getByText('pick Linus'));
    expect(screen.getByRole('region', { name: 'Employee details' })).not.toHaveTextContent(/not placed in the office/i);
  });

  it('closing the panel disables Focus again', () => {
    render(<Office />);
    fireEvent.click(screen.getByText('pick Linus'));
    fireEvent.click(screen.getByRole('button', { name: 'Close panel' }));
    expect(screen.getByRole('button', { name: 'Focus on selected' })).toBeDisabled();
  });
});