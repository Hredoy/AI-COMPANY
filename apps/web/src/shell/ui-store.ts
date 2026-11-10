import { create } from 'zustand';

export type SidebarMode = 'open' | 'rail';
const KEY = 'aico.sidebar';

function load(): SidebarMode {
  try { return localStorage.getItem(KEY) === 'rail' ? 'rail' : 'open'; } catch { return 'open'; }
}
function save(m: SidebarMode): void {
  try { localStorage.setItem(KEY, m); } catch { /* storage blocked: not remembered */ }
}

interface UiState {
  sidebar: SidebarMode;
  paletteOpen: boolean;
  toggleSidebar: () => void;
  setPalette: (open: boolean) => void;
}

export const useUi = create<UiState>((set, get) => ({
  sidebar: load(),
  paletteOpen: false,
  toggleSidebar: () => {
    const next: SidebarMode = get().sidebar === 'open' ? 'rail' : 'open';
    save(next);
    set({ sidebar: next });
  },
  setPalette: (paletteOpen) => set({ paletteOpen }),
}));
