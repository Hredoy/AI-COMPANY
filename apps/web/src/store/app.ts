import { create } from 'zustand';
import type { AuthUser } from '@aico/shared-types';

export type View = 'office' | 'tasks' | 'playbooks' | 'chat' | 'meetings' | 'memory' | 'command' | 'comms' | 'usage' | 'llms';

interface AppState {
  view: View;
  selectedProjectId: string | null;
  user: AuthUser | null;
  setView: (v: View) => void;
  selectProject: (id: string | null) => void;
  setUser: (u: AuthUser | null) => void;
}

export const useApp = create<AppState>((set) => ({
  view: 'office',
  selectedProjectId: null,
  user: null,
  setView: (view) => set({ view }),
  selectProject: (selectedProjectId) => set({ selectedProjectId }),
  setUser: (user) => set({ user }),
}));
