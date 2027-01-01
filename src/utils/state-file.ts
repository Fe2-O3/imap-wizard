/**
 * Small JSON files in the state directory that several processes write: one
 * IMAP Wizard runs per AI app, and a crash or a full disk can hit any of them.
 */

import { chmod, mkdir, open, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

/**
 * Write a state file whole. Temp file then rename: a reader never sees a
 * half-written file. Owner-only, because these hold account names and mail ids.
 */
export async function writeStateFile(file: string, state: unknown): Promise<void> {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  try {
    await writeFile(tmp, JSON.stringify(state, null, 2), { encoding: 'utf8', mode: 0o600 });
    await rename(tmp, file);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
  await chmod(file, 0o600);
}

/** The last writer of each file in this process, so they queue instead of racing for the lock. */
const lastInProcess = new Map<string, Promise<unknown>>();

/**
 * Hold `<file>.lock` while `fn` reads and rewrites the file.
 * Uses exclusive file creation (O_CREAT | O_EXCL) to prevent concurrent writes.
 */
export async function withStateLock<T>(file: string, fn: () => Promise<T>): Promise<T> {
  const previous = lastInProcess.get(file) ?? Promise.resolve();
  const run = previous.catch(() => undefined).then(async () => lockAcrossProcesses(file, fn));
  lastInProcess.set(file, run);
  return run;
}

async function lockAcrossProcesses<T>(file: string, fn: () => Promise<T>): Promise<T> {
  const lockFile = `${file}.lock`;
  await mkdir(dirname(lockFile), { recursive: true, mode: 0o700 });

  const acquire = async (retries: number): Promise<Awaited<ReturnType<typeof open>>> => {
    try {
      return await open(lockFile, 'wx');
    } catch {
      if (retries <= 0) {
        // Stale lock fallback — force acquire after retries exhausted
        return open(lockFile, 'w');
      }
      await new Promise((resolve) => {
        setTimeout(resolve, 50);
      });
      return acquire(retries - 1);
    }
  };

  const lockHandle = await acquire(20);

  try {
    return await fn();
  } finally {
    await lockHandle.close();
    await unlink(lockFile).catch(() => {});
  }
}
