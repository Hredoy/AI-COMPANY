import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { AttentionItem } from './attention';
import { AttentionList } from './AttentionList';

const items: AttentionItem[] = [
  { id: 'BE-001', name: 'Ada Lovelace', kind: 'blocked', detail: 'Needs the staging API key' },
  { id: 'BE-003', name: 'Grace Hopper', kind: 'failed', detail: 'Last session failed (worktree)' },
  { id: 'BE-002', name: 'Linus Torvalds', kind: 'offline', detail: 'Lease expired' },
];
const show = (list: AttentionItem[] = items, onSelect: (id: string) => void = () => {}, selectedId: string | null = null) =>
  render(<AttentionList items={list} selectedId={selectedId} onSelect={onSelect} />);

describe('AttentionList', () => {
  it('renders nothing when nobody needs attention', () => {
    const { container } = show([]);
    expect(container).toBeEmptyDOMElement();
  });

  it('is collapsed to a counter that says how many', () => {
    show();
    const b = screen.getByRole('button', { name: 'Needs attention (3)' });
    expect(b).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Ada Lovelace')).toBeNull();
  });

  it('opens to a list with each person, the reason and what kind of problem it is', () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Needs attention (3)' }));
    expect(screen.getByRole('button', { name: /Needs attention/ })).toHaveAttribute('aria-expanded', 'true');
    const list = screen.getByRole('list', { name: 'People who need attention' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent('Ada Lovelace');
    expect(rows[0]).toHaveTextContent('Blocked');
    expect(rows[0]).toHaveTextContent('Needs the staging API key');
    expect(rows[1]).toHaveTextContent('Failed');
    expect(rows[2]).toHaveTextContent('Offline');
  });

  it('choosing a person selects them and closes the list', () => {
    const onSelect = vi.fn();
    show(items, onSelect);
    fireEvent.click(screen.getByRole('button', { name: 'Needs attention (3)' }));
    fireEvent.click(screen.getByRole('button', { name: /Select Grace Hopper/ }));
    expect(onSelect).toHaveBeenCalledWith('BE-003');
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('marks the person who is currently selected', () => {
    show(items, () => {}, 'BE-001');
    fireEvent.click(screen.getByRole('button', { name: 'Needs attention (3)' }));
    expect(screen.getByRole('button', { name: /Select Ada Lovelace/ })).toHaveAttribute('aria-current', 'true');
    expect(screen.getByRole('button', { name: /Select Grace Hopper/ })).not.toHaveAttribute('aria-current');
  });

  it('Escape closes it', () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Needs attention (3)' }));
    fireEvent.keyDown(screen.getByRole('list'), { key: 'Escape' });
    expect(screen.queryByRole('list')).toBeNull();
  });
});
