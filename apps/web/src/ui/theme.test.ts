import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyTheme, initTheme, loadThemePref, resolveTheme, saveThemePref, systemPrefersDark, useTheme } from './theme';

const mockMedia = (dark: boolean) => {
  const listeners = new Set<() => void>();
  let isDark = dark;
  vi.stubGlobal('matchMedia', vi.fn(() => ({
    get matches() { return isDark; },
    addEventListener: (_: string, cb: () => void) => listeners.add(cb),
    removeEventListener: (_: string, cb: () => void) => listeners.delete(cb),
  })));
  return { set: (v: boolean) => { isDark = v; listeners.forEach((l) => l()); } };
};

beforeEach(() => { localStorage.clear(); document.documentElement.removeAttribute('data-theme'); useTheme.setState({ pref: 'system', theme: 'dark' }); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('theme preference', () => {
  it('defaults to following the system', () => {
    expect(loadThemePref()).toBe('system');
  });
  it('round-trips light and dark and ignores junk', () => {
    saveThemePref('light');
    expect(loadThemePref()).toBe('light');
    localStorage.setItem('aico.theme', 'neon');
    expect(loadThemePref()).toBe('system');
  });
  it('survives storage that throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(loadThemePref()).toBe('system');
    expect(() => saveThemePref('dark')).not.toThrow();
  });
});

describe('resolving and applying', () => {
  it('an explicit choice wins over the system; system follows it', () => {
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
  });
  it('systemPrefersDark tolerates a browser without matchMedia', () => {
    vi.stubGlobal('matchMedia', undefined);
    expect(systemPrefersDark()).toBe(true); // the product default look
  });
  it('applyTheme marks the document so CSS and form controls follow', () => {
    applyTheme('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(document.documentElement.style.colorScheme).toBe('light');
    applyTheme('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });
});

describe('theme store', () => {
  it('setPref saves, resolves and applies in one step', () => {
    mockMedia(true);
    useTheme.getState().setPref('light');
    expect(localStorage.getItem('aico.theme')).toBe('light');
    expect(useTheme.getState().theme).toBe('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    useTheme.getState().setPref('system');
    expect(useTheme.getState().theme).toBe('dark');
  });

  it('while following the system it switches when the OS does, and stops once a choice is made', () => {
    const media = mockMedia(false);
    const stop = initTheme();
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    media.set(true);
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    useTheme.getState().setPref('light');
    media.set(true);
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    stop();
  });

  it('initTheme applies the saved choice immediately', () => {
    mockMedia(true);
    saveThemePref('light');
    const stop = initTheme();
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(useTheme.getState().pref).toBe('light');
    stop();
  });
});

describe('cross-tab sync', () => {
  it('another tab changing the theme updates this one', () => {
    mockMedia(true);
    const stop = initTheme();
    localStorage.setItem('aico.theme', 'light');
    window.dispatchEvent(new StorageEvent('storage', { key: 'aico.theme', newValue: 'light' }));
    expect(useTheme.getState().pref).toBe('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    stop();
    localStorage.setItem('aico.theme', 'dark');
    window.dispatchEvent(new StorageEvent('storage', { key: 'aico.theme', newValue: 'dark' }));
    expect(useTheme.getState().pref).toBe('light'); // no longer listening after cleanup
  });
});