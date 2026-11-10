import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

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
import { useApp } from './store/app';

const user = (role: string) => ({ id: 'u1', email: 'a@b.c', role, name: 'A', mfa_enabled: false }) as never;

describe('App navigation', () => {
  beforeEach(() => useApp.setState({ view: 'office', user: null }));

  it('shows the LLMs tab to the CEO and admins and opens the view', () => {
    for (const role of ['ceo', 'admin']) {
      useApp.setState({ view: 'llms', user: user(role) });
      const { unmount } = render(<App />);
      expect(screen.getByRole('button', { name: 'LLMs' })).toBeInTheDocument();
      expect(screen.getByText('llms-view')).toBeInTheDocument();
      unmount();
    }
  });

  it('hides the LLMs tab from a manager and does not render the view even if selected', () => {
    useApp.setState({ view: 'llms', user: user('manager') });
    render(<App />);
    expect(screen.queryByRole('button', { name: 'LLMs' })).toBeNull();
    expect(screen.queryByText('llms-view')).toBeNull();
  });
});
