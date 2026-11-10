import { create } from 'zustand';

export type ThemePref = 'light' | 'dark' | 'system';
export type Theme = 'light' | 'dark';

const KEY = 'aico.theme';

export function loadThemePref(): ThemePref {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch { return 'system'; }
}

export function saveThemePref(p: ThemePref): void {
  try { localStorage.setItem(KEY, p); } catch { /* storage blocked: the choice is simply not remembered */ }
}

/** Dark is the product's default look, used when the browser cannot tell. */
export function systemPrefersDark(): boolean {
  try {
    return typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)').matches : true;
  } catch { return true; }
}

export const resolveTheme = (pref: ThemePref, systemDark: boolean): Theme => (pref === 'system' ? (systemDark ? 'dark' : 'light') : pref);

/** Marks the document so the CSS variables and native form controls switch together. */
export function applyTheme(theme: Theme, root: HTMLElement = document.documentElement): void {
  root.setAttribute('data-theme', theme);
  root.style.colorScheme = theme;
}

interface ThemeState { pref: ThemePref; theme: Theme; setPref: (p: ThemePref) => void }

export const useTheme = create<ThemeState>((set) => ({
  pref: loadThemePref(),
  theme: resolveTheme(loadThemePref(), systemPrefersDark()),
  setPref: (pref) => {
    saveThemePref(pref);
    const theme = resolveTheme(pref, systemPrefersDark());
    applyTheme(theme);
    set({ pref, theme });
  },
}));

/** Applies the saved choice now and follows the operating system while the choice is "system". Returns a cleanup. */
export function initTheme(): () => void {
  const pref = loadThemePref();
  const theme = resolveTheme(pref, systemPrefersDark());
  applyTheme(theme);
  useTheme.setState({ pref, theme });

  let mq: MediaQueryList | null = null;
  const onChange = () => {
    if (useTheme.getState().pref !== 'system') return;
    const t = resolveTheme('system', systemPrefersDark());
    applyTheme(t);
    useTheme.setState({ theme: t });
  };
  try {
    mq = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;
    mq?.addEventListener('change', onChange);
  } catch { mq = null; }
  // Another tab changed the setting: follow it.
  const onStorage = (e: StorageEvent) => {
    if (e.key !== KEY) return;
    const p = loadThemePref();
    const t = resolveTheme(p, systemPrefersDark());
    applyTheme(t);
    useTheme.setState({ pref: p, theme: t });
  };
  window.addEventListener('storage', onStorage);
  return () => { mq?.removeEventListener('change', onChange); window.removeEventListener('storage', onStorage); };
}
