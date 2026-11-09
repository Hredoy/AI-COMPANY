import path from 'node:path';

type Platform = NodeJS.Platform;

/** Pure string check (no filesystem access): is `target` the worktree or inside it? Relative paths resolve against the worktree. */
export function isInsideWorktree(target: string, worktree: string, platform: Platform = process.platform): boolean {
  const p = platform === 'win32' ? path.win32 : path.posix;
  let w = p.resolve(worktree);
  let t = p.resolve(w, target);
  if (platform === 'win32') {
    w = w.toLowerCase();
    t = t.toLowerCase();
  }
  const rel = p.relative(w, t);
  if (rel === '') return true;
  if (rel === '..' || rel.startsWith('..' + p.sep) || p.isAbsolute(rel)) return false;
  return true;
}

const PATH_KEYS: Record<string, string> = {
  Read: 'file_path', Write: 'file_path', Edit: 'file_path', MultiEdit: 'file_path', NotebookEdit: 'notebook_path', Glob: 'path', Grep: 'path', LS: 'path',
};

const SEG = String.raw`[^;&|\n]*`;
const BASH_DENY: Array<[RegExp, string]> = [
  [new RegExp(String.raw`\bgit\b${SEG}\b(push|merge)\b`), 'git push/merge is not allowed for agents'],
  [new RegExp(String.raw`\bgit\b${SEG}\bbranch\b${SEG}\s(-d|-df|-fd|--delete)\b`), 'deleting branches is not allowed'],
  [new RegExp(String.raw`\bgit\b${SEG}\breset\b${SEG}--hard\s+origin`), 'git reset --hard origin is not allowed'],
  [new RegExp(String.raw`\bgit\b${SEG}--force`), 'forced git operations are not allowed'],
  [/\brm\s+-[a-z]*(rf|fr)[a-z]*\s+(\/\*?|~|[a-z]:[\\/]?)(\s|$)/, 'destructive delete outside the worktree is not allowed'],
];

/** Returns a human-readable reason when the tool call must be denied, otherwise null. */
export function denyReason(tool: string, input: Record<string, unknown>, worktree: string, platform: Platform = process.platform): string | null {
  const key = PATH_KEYS[tool];
  if (key) {
    const v = input[key];
    if (typeof v === 'string' && v !== '' && !isInsideWorktree(v, worktree, platform)) return `Path is outside the worktree: ${v}`;
    if (tool === 'Glob' && typeof input.pattern === 'string' && /^([A-Za-z]:[\\/]|[\\/])/.test(input.pattern)) {
      const fixed = input.pattern.split(/[*?[{]/)[0]!;
      if (!isInsideWorktree(fixed, worktree, platform)) return `Glob pattern is outside the worktree: ${input.pattern}`;
    }
    return null;
  }
  if (tool === 'Bash') {
    const cmd = typeof input.command === 'string' ? input.command.toLowerCase() : '';
    for (const [re, why] of BASH_DENY) if (re.test(cmd)) return why;
  }
  return null;
}
