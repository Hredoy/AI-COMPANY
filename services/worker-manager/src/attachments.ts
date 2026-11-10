import { constants, copyFile, lstat, mkdir, realpath, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** Where task attachments appear inside a worktree. */
export const ATTACH_DIR = '.aico-attachments';

export interface AttachmentFile { name: string; path: string; bytes: number }

/** A file the worker refuses or cannot copy. The session fails with reason `attachments`; the agent never runs without its files. */
export class AttachmentError extends Error {}

/** Plain file name: no path parts, not hidden (so it can never replace the .gitignore written next to it). */
const PLAIN_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,119}$/;
// A copy to one of these on Windows would silently go to a device and the file would vanish.
const DEVICE_NAME = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;

export const isSafeName = (name: string): boolean => PLAIN_NAME.test(name) && !DEVICE_NAME.test(name);

const inside = (root: string, p: string): boolean => {
  const rel = path.relative(root, p);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
};

/**
 * Copies the files the API listed into `<worktree>/.aico-attachments/`. Every source path must resolve (symlinks
 * included) to a regular file inside the configured attachments root, and every name must be a plain file name; all of
 * that is checked before anything is copied. The destination is treated as hostile too: the agent controls the
 * worktree and may have planted a link there, so any link is replaced rather than followed.
 */
export async function copyAttachments(files: readonly AttachmentFile[], worktree: string, root: string): Promise<number> {
  if (files.length === 0) return 0;
  let realRoot: string;
  try {
    realRoot = await realpath(root);
  } catch {
    throw new AttachmentError('The attachments folder is not available to the worker-manager.');
  }

  const plan: { from: string; name: string }[] = [];
  for (const f of files) {
    if (!isSafeName(f.name)) throw new AttachmentError(`Unsafe attachment name "${f.name}".`);
    let real: string;
    try {
      real = await realpath(path.resolve(f.path));
    } catch {
      throw new AttachmentError(`Attachment "${f.name}" is missing from storage.`);
    }
    if (!inside(realRoot, real)) throw new AttachmentError(`Attachment "${f.name}" is outside the attachments folder.`);
    if (!(await stat(real)).isFile()) throw new AttachmentError(`Attachment "${f.name}" is not a regular file.`);
    plan.push({ from: real, name: f.name });
  }

  const dir = path.join(worktree, ATTACH_DIR);
  const existing = await lstat(dir).catch(() => null);
  if (existing && (existing.isSymbolicLink() || !existing.isDirectory())) await rm(dir, { recursive: true, force: true }); // removes the link itself, never its target
  await mkdir(dir, { recursive: true });
  if (!inside(await realpath(worktree), await realpath(dir))) throw new AttachmentError('The attachments folder in the worktree is not inside it.');

  const guard = path.join(dir, '.gitignore');
  await rm(guard, { force: true });
  await writeFile(guard, '*\n', { flag: 'wx' }); // nothing in here may ever be committed
  for (const p of plan) {
    const dest = path.join(dir, p.name);
    await rm(dest, { force: true }); // a planted link here is removed, not followed
    await copyFile(p.from, dest, constants.COPYFILE_EXCL);
  }
  return plan.length;
}
