import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

vi.mock('../office/webgl', () => ({ hasWebGL: () => false }));

import { Office } from './Office';

it('renders a 2D fallback message when WebGL is unavailable', () => {
  render(<Office />);
  expect(screen.getByText(/WebGL is not available/i)).toBeInTheDocument();
});
