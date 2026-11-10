import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { MapModel } from './mapmodel';
import { Minimap } from './Minimap';

const model: MapModel = {
  viewBox: { x: -3, z: -4, w: 17, h: 9 },
  rooms: [{ key: 'engineering', name: 'Engineering Floor', accent: '#16a34a', x: -2.6, z: -3, w: 7.6, d: 7.15 }],
  dots: [
    { id: 'BE-001', name: 'Ada Lovelace', x: 0, z: 0, tone: 'busy', label: 'Working' },
    { id: 'BE-002', name: 'Linus Torvalds', x: 2, z: 1, tone: 'warn', label: 'Blocked' },
  ],
};
const show = (o: Partial<{ selectedId: string | null; dimmedIds: Set<string>; onSelect: (id: string) => void }> = {}) =>
  render(<Minimap model={model} selectedId={o.selectedId ?? null} dimmedIds={o.dimmedIds ?? new Set()} onSelect={o.onSelect ?? (() => {})} />);

describe('Minimap', () => {
  it('is a labelled group with one named, focusable dot per person', () => {
    show();
    expect(screen.getByRole('group', { name: 'Office map' })).toBeInTheDocument();
    const ada = screen.getByRole('button', { name: 'Ada Lovelace, Working' });
    expect(ada).toHaveAttribute('tabindex', '0');
    expect(screen.getByRole('button', { name: 'Linus Torvalds, Blocked' })).toBeInTheDocument();
  });

  it('clicking a dot selects that person', () => {
    const onSelect = vi.fn();
    show({ onSelect });
    fireEvent.click(screen.getByRole('button', { name: 'Linus Torvalds, Blocked' }));
    expect(onSelect).toHaveBeenCalledWith('BE-002');
  });

  it('Enter and Space select from the keyboard', () => {
    const onSelect = vi.fn();
    show({ onSelect });
    const ada = screen.getByRole('button', { name: 'Ada Lovelace, Working' });
    fireEvent.keyDown(ada, { key: 'Enter' });
    fireEvent.keyDown(ada, { key: ' ' });
    expect(onSelect).toHaveBeenCalledTimes(2);
    expect(onSelect).toHaveBeenCalledWith('BE-001');
  });

  it('marks the selected person with a ring and says so to assistive technology', () => {
    show({ selectedId: 'BE-001' });
    expect(screen.getAllByTestId('selected-ring')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Ada Lovelace, Working' })).toHaveAttribute('aria-current', 'true');
    expect(screen.getByRole('button', { name: 'Linus Torvalds, Blocked' })).not.toHaveAttribute('aria-current');
  });

  it('fades people who do not match the current search or filters', () => {
    show({ dimmedIds: new Set(['BE-002']) });
    expect(screen.getByRole('button', { name: 'Linus Torvalds, Blocked' })).toHaveAttribute('data-dimmed', 'true');
    expect(screen.getByRole('button', { name: 'Ada Lovelace, Working' })).not.toHaveAttribute('data-dimmed');
  });

  it('shows the room names on hover (as titles) and can be hidden to give the 3D view room', () => {
    show();
    expect(screen.getByText('Engineering Floor', { selector: 'title' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Hide map' }));
    expect(screen.queryByRole('group', { name: 'Office map' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show map' }));
    expect(screen.getByRole('group', { name: 'Office map' })).toBeInTheDocument();
  });
});
