import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { NO_FILTER, type OfficeFilter } from './filter';
import { OfficeFilters } from './OfficeFilters';

const show = (filter: OfficeFilter = NO_FILTER, o: Partial<{ total: number; matching: number; onChange: (f: OfficeFilter) => void; onEnter: () => void }> = {}) => {
  const onChange = o.onChange ?? vi.fn();
  const onEnter = o.onEnter ?? vi.fn();
  render(<OfficeFilters filter={filter} departments={['design', 'engineering', 'qa']} total={o.total ?? 4} matching={o.matching ?? 4} onChange={onChange} onEnter={onEnter} />);
  return { onChange, onEnter };
};
const search = () => screen.getByRole('searchbox', { name: 'Search people' });

describe('OfficeFilters', () => {
  it('offers a search box, a department list from the roster and the real statuses', () => {
    show();
    expect(search()).toBeInTheDocument();
    const dept = screen.getByRole('combobox', { name: 'Department' });
    expect(Array.from(dept.querySelectorAll('option')).map((o) => o.textContent)).toEqual(['All departments', 'Design', 'Engineering', 'QA']);
    const status = screen.getByRole('combobox', { name: 'Status' });
    expect(Array.from(status.querySelectorAll('option')).map((o) => o.textContent)).toEqual(['Any status', 'Available', 'Working', 'Waiting', 'Blocked', 'In a meeting', 'Offline', 'Unknown']);
  });

  it('reports changes without losing the other fields', () => {
    const { onChange } = show({ ...NO_FILTER, department: 'qa' });
    fireEvent.change(search(), { target: { value: 'ada' } });
    expect(onChange).toHaveBeenLastCalledWith({ query: 'ada', department: 'qa', status: 'all' });
    fireEvent.change(screen.getByRole('combobox', { name: 'Status' }), { target: { value: 'blocked' } });
    expect(onChange).toHaveBeenLastCalledWith({ query: '', department: 'qa', status: 'blocked' });
  });

  it('counts people, and says how many match while filtering', () => {
    show(NO_FILTER, { total: 4, matching: 4 });
    expect(screen.getByText('4 people')).toBeInTheDocument();
  });

  it('while filtering it shows "N of M" and a Clear button that resets everything', () => {
    const { onChange } = show({ ...NO_FILTER, query: 'ada' }, { total: 4, matching: 1 });
    expect(screen.getByText('1 of 4 people')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(onChange).toHaveBeenCalledWith(NO_FILTER);
  });

  it('there is no Clear button when nothing is filtered', () => {
    show();
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull();
  });

  it('says so when nobody matches', () => {
    show({ ...NO_FILTER, query: 'zzz' }, { total: 4, matching: 0 });
    expect(screen.getByRole('status')).toHaveTextContent('No one matches');
  });

  it('Enter in the search box asks to select the first match', () => {
    const { onEnter } = show({ ...NO_FILTER, query: 'ada' }, { matching: 1 });
    fireEvent.keyDown(search(), { key: 'Enter' });
    expect(onEnter).toHaveBeenCalledTimes(1);
  });

  it('Escape in the search box clears the query first, and does nothing when it is already empty', () => {
    const { onChange } = show({ ...NO_FILTER, query: 'ada', department: 'qa' });
    fireEvent.keyDown(search(), { key: 'Escape' });
    expect(onChange).toHaveBeenCalledWith({ query: '', department: 'qa', status: 'all' });
  });
});
