import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = path.resolve(__dirname, '..');
const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
  const p = path.join(dir, f);
  return statSync(p).isDirectory() ? walk(p) : p.endsWith('.tsx') && !p.endsWith('.test.tsx') ? [p] : [];
});

/** Classes the light theme forces to white text (the `:is(...)` list in index.css). */
function lightSafe(): Set<string> {
  const css = readFileSync(path.join(SRC, 'index.css'), 'utf8');
  const m = /:root\[data-theme='light'\] :is\(([^)]*)\)\s*\{\s*color:\s*#fff/.exec(css);
  expect(m, 'the light-theme white-text rule is missing from index.css').not.toBeNull();
  return new Set(m![1]!.split(',').map((s) => s.trim().replace(/^\./, '')));
}

describe('light theme contrast guard', () => {
  it('every strong coloured fill without its own text colour is covered by the white-text rule', () => {
    const safe = lightSafe();
    const bad: string[] = [];
    for (const file of walk(SRC)) {
      const text = readFileSync(file, 'utf8');
      for (const m of text.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\})/g)) {
        const cls = (m[1] ?? m[2] ?? '').replace(/\$\{[^}]*\}/g, ' ');
        const fills = cls.match(/(?<![:\w-])bg-(?:red|emerald|amber|indigo|sky)-[5-8]00(?![/\w])/g) ?? [];
        const hasOwnText = /(?<![:\w-])text-(?:white|black|slate|red|emerald|amber|indigo|sky|\[#)/.test(cls);
        if (hasOwnText) continue;
        for (const f of fills) if (!safe.has(f)) bad.push(`${path.relative(SRC, file)}: ${f} in "${cls.trim().slice(0, 70)}"`);
      }
    }
    expect(bad, `these fills would show dark text on a dark fill in the light theme:\n${bad.join('\n')}`).toEqual([]);
  });
});