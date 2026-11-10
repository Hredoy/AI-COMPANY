import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RosterItem } from '@aico/shared-types';

const person = (id: string, name: string): RosterItem => ({ employee_id: id, name, role: 'Developer', department_key: 'engineering', avatar: null, workstation: null, status: 'simulated' });
const roster = [person('BE-001', 'Ada Lovelace'), person('BE-002', 'Linus Torvalds')];

vi.mock('../office/webgl', () => ({ hasWebGL: () => true }));
vi.mock('../office/useOfficeData', () => ({ useOfficeData: () => ({ layout: { rooms: [] }, roster, error: null }) }));
vi.mock('../office/useOfficeState', () => ({ useOfficeState: () => ({ states: {}, loaded: true, connection: 'live' }) }));
vi.mock('../office/OfficeCanvas', () => ({
  OfficeCanvas: ({ cameraRequest, onSelect }: { cameraRequest?: { kind: string; id?: string; nonce: number } | null; onSelect?: (id: string | null) => void }) => (
    <div data-testid="canvas" data-camera={cameraRequest ? `${cameraRequest.kind}:${cameraRequest.id ?? ''}:${cameraRequest.nonce}` : ''}>
      <button onClick={() => onSelect?.('BE-002')}>pick Linus</button>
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
    expect(cam()).toBe('overview::2'); // pressing again after orbiting must work too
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

  it('closing the panel disables Focus again', () => {
    render(<Office />);
    fireEvent.click(screen.getByText('pick Linus'));
    fireEvent.click(screen.getByRole('button', { name: 'Close panel' }));
    expect(screen.getByRole('button', { name: 'Focus on selected' })).toBeDisabled();
  });
});
