import { copyFile, mkdir, realpath, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** Where task attachments appear inside a worktree. */
export const ATTACH_DIR = '.aico-attachments';

export interface AttachmentFile { name: string; path: string; bytes: number }

/** A file the worker refuses or cannot copy. The session fails with reason `attachments`; the agent never runs without its files. */
export class AttachmentError extends Error {}

/** Plain file name: no path parts, not hidden (so it can never replace the .gitignore written next to it). */
export const SAFE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,119}$/;

const inside = (root: string, p: string): boolean => {
  const rel = path.relative(root, p);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
};

/**
 * Copies the files the API listed into `<worktree>/.aico-attachments/`. Every path must resolve (symlinks included) to a
 * regular file inside the configured attachments root, and every name must be a plain file name; all of that is checked
 * before anything is copied. Nothing here trusts the request.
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
    if (!SAFE_NAME.test(f.name)) throw new AttachmentError(`Unsafe attachment name "${f.name}".`);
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
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, '.gitignore'), '*\n'); // nothing in here may ever be committed
  for (const p of plan) await copyFile(p.from, path.join(dir, p.name));
  return plan.length;
}
