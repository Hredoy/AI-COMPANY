import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CommandPalette } from './CommandPalette';
import { setToken } from '../api/client';
import { useApp } from '../store/app';
import { useTheme } from '../ui/theme';
import { useUi } from './ui-store';

const user = (role: string) => ({ id: 'u1', email: 'dana@example.com', role, name: 'Dana' }) as never;

beforeEach(() => {
  localStorage.clear();
  useApp.setState({ view: 'office', user: user('ceo') });
  useUi.setState({ sidebar: 'open', paletteOpen: true });
  useTheme.setState({ pref: 'system', theme: 'dark' });
});
afterEach(() => { vi.unstubAllGlobals(); setToken(null); });

const input = () => screen.getByRole('combobox');
const labels = () => screen.getAllByRole('option').map((o) => o.textContent ?? '');

describe('CommandPalette', () => {
  it('renders nothing while closed', () => {
    useUi.setState({ paletteOpen: false });
    render(<CommandPalette />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('opens as a labelled modal dialog with the search box focused', () => {
    render(<CommandPalette />);
    expect(screen.getByRole('dialog', { name: 'Command palette' })).toHaveAttribute('aria-modal', 'true');
    expect(input()).toHaveFocus();
  });

  it('lists the places the user may go and the actions', () => {
    render(<CommandPalette />);
    const l = labels().join(' | ');
    for (const t of ['Go to Virtual Office', 'Go to Tasks', 'Go to Meetings', 'Go to Chat', 'Go to Memory', 'Go to Command Center', 'Go to Communication', 'Go to LLMs', 'Sign out']) expect(l).toContain(t);
    expect(l).toMatch(/Theme: Light/);
    expect(l).toMatch(/Theme: Dark/);
  });

  it('does not offer LLMs to a manager', () => {
    useApp.setState({ user: user('manager') });
    render(<CommandPalette />);
    expect(labels().join(' | ')).not.toContain('LLMs');
  });

  it('filters as you type, ignoring case, and says so when nothing matches', () => {
    render(<CommandPalette />);
    fireEvent.change(input(), { target: { value: 'TASK' } });
    expect(labels()).toEqual(['Go to Tasks']);
    fireEvent.change(input(), { target: { value: 'zzzz' } });
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    expect(screen.getByText('No results')).toBeInTheDocument();
  });

  it('matches on keywords too (for example "dark" finds the theme action)', () => {
    render(<CommandPalette />);
    fireEvent.change(input(), { target: { value: 'dark' } });
    expect(labels().join(' ')).toContain('Theme: Dark');
  });

  it('arrow keys move the highlight (and wrap), and Enter runs it and closes', () => {
    render(<CommandPalette />);
    expect(screen.getAllByRole('option')[0]).toHaveAttribute('aria-selected', 'true');
    expect(input()).toHaveAttribute('aria-activedescendant', screen.getAllByRole('option')[0]!.id);
    fireEvent.keyDown(input(), { key: 'ArrowDown' });
    expect(screen.getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(input(), { key: 'ArrowUp' });
    fireEvent.keyDown(input(), { key: 'ArrowUp' }); // wraps to the last
    expect(screen.getAllByRole('option').at(-1)).toHaveAttribute('aria-selected', 'true');
    fireEvent.change(input(), { target: { value: 'meetings' } });
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(useApp.getState().view).toBe('meetings');
    expect(useUi.getState().paletteOpen).toBe(false);
  });

  it('clicking a result runs it', () => {
    render(<CommandPalette />);
    fireEvent.click(screen.getByRole('option', { name: /Go to Memory/ }));
    expect(useApp.getState().view).toBe('memory');
    expect(useUi.getState().paletteOpen).toBe(false);
  });

  it('a theme action switches the theme', () => {
    render(<CommandPalette />);
    fireEvent.click(screen.getByRole('option', { name: /Theme: Light/ }));
    expect(useTheme.getState().pref).toBe('light');
  });

  it('the sign-out action signs out', async () => {
    setToken('tok');
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
    render(<CommandPalette />);
    fireEvent.click(screen.getByRole('option', { name: /Sign out/ }));
    await waitFor(() => expect(useApp.getState().user).toBeNull());
  });

  it('Escape closes it and returns focus to where it was', () => {
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();
    useUi.setState({ paletteOpen: false });
    const { rerender } = render(<CommandPalette />);
    useUi.setState({ paletteOpen: true });
    rerender(<CommandPalette />);
    expect(input()).toHaveFocus();
    fireEvent.keyDown(input(), { key: 'Escape' });
    expect(useUi.getState().paletteOpen).toBe(false);
    rerender(<CommandPalette />);
    expect(opener).toHaveFocus();
    opener.remove();
  });

  it('clicking the backdrop closes it', () => {
    render(<CommandPalette />);
    fireEvent.mouseDown(screen.getByTestId('palette-backdrop'));
    expect(useUi.getState().paletteOpen).toBe(false);
  });

  it('Tab does not leave the dialog (focus stays on the search box)', () => {
    render(<CommandPalette />);
    const ev = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    input().dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    expect(input()).toHaveFocus();
  });

  it('starts from a clean search each time it opens', () => {
    const { rerender } = render(<CommandPalette />);
    fireEvent.change(input(), { target: { value: 'tasks' } });
    useUi.setState({ paletteOpen: false });
    rerender(<CommandPalette />);
    useUi.setState({ paletteOpen: true });
    rerender(<CommandPalette />);
    expect((input() as HTMLInputElement).value).toBe('');
    expect(screen.getAllByRole('option').length).toBeGreaterThan(1);
  });
});

describe('CommandPalette: accessibility and focus (review fixes)', () => {
  it('option ids follow the command, not its position, so the active descendant changes when the list is filtered', () => {
    render(<CommandPalette />);
    expect(screen.getAllByRole('option')[0]!.id).toBe('cmd-go-office');
    fireEvent.change(input(), { target: { value: 'tasks' } });
    expect(screen.getAllByRole('option')[0]!.id).toBe('cmd-go-tasks');
    expect(input()).toHaveAttribute('aria-activedescendant', 'cmd-go-tasks');
  });

  it('keeps one status region mounted so "No results" is announced when it appears', () => {
    render(<CommandPalette />);
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('');
    fireEvent.change(input(), { target: { value: 'zzzz' } });
    expect(screen.getByRole('status')).toBe(status); // the same element, now with text
    expect(status).toHaveTextContent('No results');
  });

  it('gives focus to the main area when the element that opened it is gone (for example after navigating)', () => {
    const main = document.createElement('main');
    main.id = 'main';
    main.tabIndex = -1;
    document.body.appendChild(main);
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();
    useUi.setState({ paletteOpen: false });
    const { rerender } = render(<CommandPalette />);
    useUi.setState({ paletteOpen: true });
    rerender(<CommandPalette />);
    opener.remove();
    fireEvent.keyDown(input(), { key: 'Escape' });
    rerender(<CommandPalette />);
    expect(main).toHaveFocus();
    main.remove();
  });

  it('a click on the backdrop does not let the browser steal the restored focus', () => {
    render(<CommandPalette />);
    const notPrevented = fireEvent.mouseDown(screen.getByTestId('palette-backdrop'));
    expect(notPrevented).toBe(false); // default prevented
  });
});