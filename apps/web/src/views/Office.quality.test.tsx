import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('../office/webgl', () => ({ hasWebGL: () => true }));
vi.mock('../office/useOfficeData', () => ({ useOfficeData: () => ({ layout: { rooms: [] }, roster: [], error: null }) }));
vi.mock('../office/useOfficeState', () => ({ useOfficeState: () => ({ states: {}, loaded: true, connection: 'live' }) }));
vi.mock('../office/OfficeCanvas', () => ({
  OfficeCanvas: ({ quality, onFrameSamples }: { quality: string; onFrameSamples?: (ms: number[]) => void }) => (
    <div data-testid="canvas" data-quality={quality}>
      <button onClick={() => onFrameSamples?.(Array(120).fill(40))}>slow frames</button>
    </div>
  ),
}));

import { Office } from './Office';

afterEach(() => localStorage.clear());

it('toggles quality, passes it to the canvas and remembers the choice', () => {
  render(<Office />);
  expect(screen.getByTestId('canvas')).toHaveAttribute('data-quality', 'high');
  fireEvent.click(screen.getByRole('button', { name: /quality: high/i }));
  expect(screen.getByTestId('canvas')).toHaveAttribute('data-quality', 'low');
  expect(localStorage.getItem('aico.office.quality')).toBe('low');
  expect(screen.getByRole('button', { name: /quality: low/i })).toBeInTheDocument();
});

it('falls back to Low once when frames are slow, tells the user, and does not overwrite the saved choice', () => {
  render(<Office />);
  fireEvent.click(screen.getByText('slow frames'));
  expect(screen.getByTestId('canvas')).toHaveAttribute('data-quality', 'low');
  expect(screen.getByText(/switched to low quality/i)).toBeInTheDocument();
  expect(localStorage.getItem('aico.office.quality')).toBeNull();
});

it('an explicit choice of High is not overridden by the automatic fallback', () => {
  render(<Office />);
  fireEvent.click(screen.getByRole('button', { name: /quality: high/i })); // -> low
  fireEvent.click(screen.getByRole('button', { name: /quality: low/i })); // -> high, chosen by the user
  fireEvent.click(screen.getByText('slow frames'));
  expect(screen.getByTestId('canvas')).toHaveAttribute('data-quality', 'high');
  expect(screen.queryByText(/switched to low quality/i)).toBeNull();
});