import { lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AttachmentError, copyAttachments, ATTACH_DIR } from './attachments.js';

let base: string;
let root: string;
let worktree: string;
beforeEach(async () => {
  base = await mkdtemp(path.join(tmpdir(), 'aico att '));
  root = path.join(base, 'attachments');
  worktree = path.join(base, 'wt');
  await mkdir(path.join(root, 'task', 't1'), { recursive: true });
  await mkdir(worktree, { recursive: true });
});
afterEach(() => rm(base, { recursive: true, force: true }));

const stored = async (name: string, content: string) => {
  const p = path.join(root, 'task', 't1', name);
  await writeFile(p, content);
  return p;
};

describe('copyAttachments', () => {
  it('copies each file into .aico-attachments under its safe name and adds a .gitignore that hides them', async () => {
    const a = await stored('11111111.txt', 'spec text');
    const b = await stored('22222222.png', 'PNGDATA');
    const n = await copyAttachments([{ name: 'Spec.txt', path: a, bytes: 9 }, { name: 'shot.png', path: b, bytes: 7 }], worktree, root);
    expect(n).toBe(2);
    expect(await readFile(path.join(worktree, ATTACH_DIR, 'Spec.txt'), 'utf8')).toBe('spec text');
    expect(await readFile(path.join(worktree, ATTACH_DIR, 'shot.png'), 'utf8')).toBe('PNGDATA');
    expect((await readFile(path.join(worktree, ATTACH_DIR, '.gitignore'), 'utf8')).trim()).toBe('*');
  });

  it('does nothing, and creates no folder, for an empty list', async () => {
    expect(await copyAttachments([], worktree, root)).toBe(0);
    expect(existsSync(path.join(worktree, ATTACH_DIR))).toBe(false);
  });

  it('refuses a path outside the attachments root and copies nothing at all', async () => {
    const ok = await stored('a.txt', 'ok');
    const outside = path.join(base, 'secret.txt');
    await writeFile(outside, 'not for agents');
    await expect(copyAttachments([{ name: 'a.txt', path: ok, bytes: 2 }, { name: 'x.txt', path: outside, bytes: 3 }], worktree, root)).rejects.toBeInstanceOf(AttachmentError);
    expect(existsSync(path.join(worktree, ATTACH_DIR))).toBe(false);
  });

  it('refuses a ../ traversal that resolves outside the root', async () => {
    await writeFile(path.join(base, 'secret.txt'), 'x');
    const sneaky = path.join(root, 'task', 't1', '..', '..', '..', 'secret.txt');
    await expect(copyAttachments([{ name: 'x.txt', path: sneaky, bytes: 1 }], worktree, root)).rejects.toBeInstanceOf(AttachmentError);
  });

  it('refuses a symlink inside the root that points outside it', async () => {
    const outside = path.join(base, 'secret.txt');
    await writeFile(outside, 'x');
    const link = path.join(root, 'task', 't1', 'link.txt');
    try { await symlink(outside, link); } catch { return; } // no symlink privilege on this machine: nothing to test
    await expect(copyAttachments([{ name: 'x.txt', path: link, bytes: 1 }], worktree, root)).rejects.toBeInstanceOf(AttachmentError);
  });

  it('refuses a missing file, a directory, and unsafe target names', async () => {
    const dir = path.join(root, 'task', 't1', 'adir');
    await mkdir(dir);
    const good = await stored('g.txt', 'x');
    await expect(copyAttachments([{ name: 'a.txt', path: path.join(root, 'task', 't1', 'gone.txt'), bytes: 1 }], worktree, root)).rejects.toThrow(/missing/i);
    await expect(copyAttachments([{ name: 'a.txt', path: dir, bytes: 1 }], worktree, root)).rejects.toBeInstanceOf(AttachmentError);
    for (const name of ['../x.txt', 'a/b.txt', '..', '.', 'a\\b.txt', '', 'x'.repeat(121)]) {
      await expect(copyAttachments([{ name, path: good, bytes: 1 }], worktree, root), JSON.stringify(name)).rejects.toBeInstanceOf(AttachmentError);
    }
    expect(existsSync(path.join(worktree, ATTACH_DIR))).toBe(false);
  });

  it('can run again for the same worktree (recovery) and overwrites', async () => {
    const a = await stored('a.txt', 'v1');
    await copyAttachments([{ name: 'A.txt', path: a, bytes: 2 }], worktree, root);
    await writeFile(a, 'v2');
    await copyAttachments([{ name: 'A.txt', path: a, bytes: 2 }], worktree, root);
    expect(await readFile(path.join(worktree, ATTACH_DIR, 'A.txt'), 'utf8')).toBe('v2');
    expect((await readdir(path.join(worktree, ATTACH_DIR))).sort()).toEqual(['.gitignore', 'A.txt']);
  });

  it('fails clearly when the attachments root itself does not exist', async () => {
    const a = await stored('a.txt', 'x');
    await expect(copyAttachments([{ name: 'a.txt', path: a, bytes: 1 }], worktree, path.join(base, 'nope'))).rejects.toBeInstanceOf(AttachmentError);
  });
});

describe('links planted inside the worktree (the agent controls that folder)', () => {
  it('does not write through a junction or symlink at .aico-attachments, as on a resumed or restarted worktree', async () => {
    const victim = path.join(base, 'victim');
    await mkdir(victim);
    const link = path.join(worktree, ATTACH_DIR);
    try { await symlink(victim, link, 'junction'); } catch { return; } // cannot create links here: nothing to test
    const a = await stored('a.txt', 'payload');
    await copyAttachments([{ name: 'A.txt', path: a, bytes: 7 }], worktree, root);
    expect(await readdir(victim)).toEqual([]); // the folder the link pointed at is untouched
    expect(await readFile(path.join(worktree, ATTACH_DIR, 'A.txt'), 'utf8')).toBe('payload');
    expect((await lstat(link)).isSymbolicLink()).toBe(false);
  });

  it('does not follow a link planted where an attachment will be written', async () => {
    const outside = path.join(base, 'outside.txt');
    await writeFile(outside, 'original');
    await mkdir(path.join(worktree, ATTACH_DIR));
    try { await symlink(outside, path.join(worktree, ATTACH_DIR, 'A.txt'), 'file'); } catch { return; }
    const a = await stored('a.txt', 'payload');
    await copyAttachments([{ name: 'A.txt', path: a, bytes: 7 }], worktree, root);
    expect(await readFile(outside, 'utf8')).toBe('original');
    expect(await readFile(path.join(worktree, ATTACH_DIR, 'A.txt'), 'utf8')).toBe('payload');
  });

  it('does not follow a link planted at .gitignore either', async () => {
    const outside = path.join(base, 'outside-ignore');
    await writeFile(outside, 'keep me');
    await mkdir(path.join(worktree, ATTACH_DIR));
    try { await symlink(outside, path.join(worktree, ATTACH_DIR, '.gitignore'), 'file'); } catch { return; }
    const a = await stored('a.txt', 'x');
    await copyAttachments([{ name: 'A.txt', path: a, bytes: 1 }], worktree, root);
    expect(await readFile(outside, 'utf8')).toBe('keep me');
  });
});

describe('Windows device names', () => {
  it('are refused as attachment names (a copy to NUL would silently lose the file)', async () => {
    const good = await stored('g.txt', 'x');
    for (const name of ['NUL.txt', 'nul', 'CON', 'con.md', 'COM1.log', 'lpt9.txt', 'AUX.json', 'prn.csv']) {
      await expect(copyAttachments([{ name, path: good, bytes: 1 }], worktree, root), name).rejects.toBeInstanceOf(AttachmentError);
    }
  });
});