import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const html = readFileSync(path.resolve(__dirname, '../../index.html'), 'utf8');
const script = /<script>([\s\S]*?)<\/script>/.exec(html)![1]!;

beforeEach(() => { document.documentElement.removeAttribute('data-theme'); localStorage.clear(); });
afterEach(() => vi.unstubAllGlobals());

const run = () => new Function(script)();
const media = (dark: boolean) => vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: dark })));

describe('the no-flash script in index.html', () => {
  it('uses the saved choice', () => {
    media(false);
    localStorage.setItem('aico.theme', 'dark');
    run();
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });
  it('follows the operating system when nothing is saved', () => {
    media(false);
    run();
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    media(true);
    run();
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });
  it('still follows the operating system when storage is blocked (same answer as theme.ts, so no flip after load)', () => {
    media(false);
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    run();
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });
});