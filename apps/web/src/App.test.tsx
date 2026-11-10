import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./views/Office', () => ({ Office: () => <div>office-view</div> }));
vi.mock('./views/CommandCenter', () => ({ CommandCenter: () => <div>command-view</div> }));
vi.mock('./views/Tasks', () => ({ TasksView: () => <div>tasks-view</div> }));
vi.mock('./views/Chat', () => ({ ChatView: () => <div>chat-view</div> }));
vi.mock('./views/Meetings', () => ({ MeetingsView: () => <div>meetings-view</div> }));
vi.mock('./views/Memory', () => ({ MemoryView: () => <div>memory-view</div> }));
vi.mock('./views/Comms', () => ({ Comms: () => <div>comms-view</div> }));
vi.mock('./views/Login', () => ({ Login: () => <div>login-view</div> }));
vi.mock('./views/Llms', async (orig) => ({ ...(await orig<typeof import('./views/Llms')>()), LlmsView: () => <div>llms-view</div> }));

import { App } from './App';
import { getToken, setToken } from './api/client';
import { useApp } from './store/app';
import { useToast } from './ui/toast';
import { useTheme } from './ui/theme';
import { useUi } from './shell/ui-store';

const user = (role: string) => ({ id: 'u1', email: 'dana@example.com', role, name: 'Dana' }) as never;

beforeEach(() => {
  localStorage.clear();
  document.documentElement.setAttribute('data-theme', 'dark');
  useApp.setState({ view: 'office', user: null });
  useUi.setState({ sidebar: 'open', paletteOpen: false });
  useToast.setState({ items: [] });
  useTheme.setState({ pref: 'system', theme: 'dark' });
});
afterEach(() => { vi.unstubAllGlobals(); setToken(null); });

describe('App navigation', () => {
  it('shows the sign-in screen when nobody is signed in', () => {
    render(<App />);
    expect(screen.getByText('login-view')).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Main' })).toBeNull();
  });

  it('shows the LLMs entry to the CEO and admins and opens the view', () => {
    for (const role of ['ceo', 'admin']) {
      useApp.setState({ view: 'llms', user: user(role) });
      const { unmount } = render(<App />);
      expect(screen.getByRole('button', { name: 'LLMs' })).toBeInTheDocument();
      expect(screen.getByText('llms-view')).toBeInTheDocument();
      unmount();
    }
  });

  it('hides LLMs and its Admin group from a manager and does not render the view even if selected', () => {
    useApp.setState({ view: 'llms', user: user('manager') });
    render(<App />);
    expect(screen.queryByRole('button', { name: 'LLMs' })).toBeNull();
    expect(screen.queryByText('Admin')).toBeNull();
    expect(screen.queryByText('llms-view')).toBeNull();
  });

  it('groups the entries, marks the current one and switches view on click', () => {
    useApp.setState({ user: user('ceo') });
    render(<App />);
    const nav = screen.getByRole('navigation', { name: 'Main' });
    for (const g of ['Workspace', 'Knowledge', 'Company', 'Admin']) expect(within(nav).getByText(g)).toBeInTheDocument();
    expect(within(nav).getByRole('button', { name: 'Virtual Office' })).toHaveAttribute('aria-current', 'page');
    expect(within(nav).getByRole('button', { name: 'Tasks' })).not.toHaveAttribute('aria-current');
    fireEvent.click(within(nav).getByRole('button', { name: 'Tasks' }));
    expect(screen.getByText('tasks-view')).toBeInTheDocument();
    expect(within(nav).getByRole('button', { name: 'Tasks' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('heading', { level: 1, name: 'Tasks' })).toBeInTheDocument();
  });

  it('offers a skip link to the main content', () => {
    useApp.setState({ user: user('viewer') });
    render(<App />);
    const skip = screen.getByRole('link', { name: 'Skip to content' });
    expect(skip).toHaveAttribute('href', '#main');
    expect(document.getElementById('main')).not.toBeNull();
  });
});

describe('sidebar', () => {
  it('collapses to an icon rail (names stay available) and remembers it', () => {
    useApp.setState({ user: user('ceo') });
    render(<App />);
    const toggle = screen.getByRole('button', { name: 'Collapse sidebar' });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(toggle);
    expect(screen.getByRole('button', { name: 'Expand sidebar' })).toHaveAttribute('aria-expanded', 'false');
    expect(localStorage.getItem('aico.sidebar')).toBe('rail');
    expect(screen.getByRole('button', { name: 'Tasks' })).toBeInTheDocument(); // still reachable by name
    expect(screen.queryByText('Workspace')).toBeNull(); // group headings are only shown when open
  });

  it('shows who is signed in', () => {
    useApp.setState({ user: user('ceo') });
    render(<App />);
    expect(screen.getByText('dana@example.com')).toBeInTheDocument();
    expect(screen.getByText('CEO')).toBeInTheDocument();
  });
});

describe('sign out', () => {
  it('calls the API, forgets the token and returns to the sign-in screen', async () => {
    setToken('tok');
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    useApp.setState({ user: user('ceo') });
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await screen.findByText('login-view');
    expect(getToken()).toBeNull();
    expect((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[0]).toBe('/api/v1/auth/logout');
    expect(useApp.getState().user).toBeNull();
  });

  it('still signs out locally when the API cannot be reached (a dead session must not trap you)', async () => {
    setToken('tok');
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    useApp.setState({ user: user('ceo') });
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await screen.findByText('login-view');
    expect(getToken()).toBeNull();
  });
});

describe('theme switch and toasts', () => {
  it('cycles System, Light, Dark and applies each', () => {
    useApp.setState({ user: user('ceo') });
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /Theme: System/ }));
    expect(useTheme.getState().pref).toBe('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    fireEvent.click(screen.getByRole('button', { name: /Theme: Light/ }));
    expect(useTheme.getState().pref).toBe('dark');
    fireEvent.click(screen.getByRole('button', { name: /Theme: Dark/ }));
    expect(useTheme.getState().pref).toBe('system');
  });

  it('renders toasts raised from anywhere', () => {
    useApp.setState({ user: user('ceo') });
    render(<App />);
    act(() => { useToast.getState().push({ tone: 'success', title: 'Task created' }); });
    expect(screen.getByText('Task created')).toBeInTheDocument();
  });

  it('toasts also show on the sign-in screen', () => {
    render(<App />);
    act(() => { useToast.getState().push({ tone: 'error', title: 'Session expired' }); });
    expect(screen.getByText('Session expired')).toBeInTheDocument();
  });
});

describe('command palette entry point', () => {
  it('the header search button and Ctrl+K both open the palette', async () => {
    useApp.setState({ user: user('ceo') });
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /Search or jump to/ }));
    expect(useUi.getState().paletteOpen).toBe(true);
    act(() => useUi.setState({ paletteOpen: false }));
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    await waitFor(() => expect(useUi.getState().paletteOpen).toBe(true));
  });
});
