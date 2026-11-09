import { beforeEach, expect, it } from 'vitest';
import { useApp } from './app';

beforeEach(() => useApp.setState({ view: 'office', selectedProjectId: null }));

it('view switch preserves selected project context', () => {
  useApp.getState().selectProject('proj-1');
  useApp.getState().setView('comms');
  useApp.getState().setView('command');
  expect(useApp.getState().selectedProjectId).toBe('proj-1');
  expect(useApp.getState().view).toBe('command');
});
