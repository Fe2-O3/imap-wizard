/** Adapted from email-mcp (https://github.com/codefuturist/email-mcp), commit c5b095b, LGPL-3.0-or-later. */

import { chmod, mkdir, open, readFile, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

import { WATCHER_STATE_FILE } from '../config/xdg.js';

const LOCK_FILE = `${WATCHER_STATE_FILE}.lock`;

export interface Watermark {
  uidValidity: string;
  lastSeenUid: number;
}

interface StateFile {
  watermarks: Record<string, Watermark>;
}

function stateKey(account: string, folder: string): string {
  return Buffer.from(JSON.stringify([account, folder])).toString('base64url');
}

async function readState(): Promise<StateFile> {
  try {
    const parsed: unknown = JSON.parse(await readFile(WATCHER_STATE_FILE, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || !('watermarks' in parsed)) {
      return { watermarks: {} };
    }
    const watermarks = (parsed as { watermarks?: unknown }).watermarks;
    return watermarks && typeof watermarks === 'object' && !Array.isArray(watermarks)
      ? { watermarks: watermarks as Record<string, Watermark> }
      : { watermarks: {} };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT' || err instanceof SyntaxError) {
      return { watermarks: {} };
    }
    throw err;
  }
}

async function withStateLock<T>(fn: () => Promise<T>): Promise<T> {
  await mkdir(dirname(LOCK_FILE), { recursive: true, mode: 0o700 });
  const acquire = async (retries: number): Promise<Awaited<ReturnType<typeof open>>> => {
    try {
      return await open(LOCK_FILE, 'wx', 0o600);
    } catch {
      if (retries <= 0) return open(LOCK_FILE, 'w', 0o600);
      await new Promise((resolve) => setTimeout(resolve, 50));
      return acquire(retries - 1);
    }
  };
  const lock = await acquire(20);
  try {
    return await fn();
  } finally {
    await lock.close();
    await unlink(LOCK_FILE).catch(() => undefined);
  }
}

async function writeState(state: StateFile): Promise<void> {
  await mkdir(dirname(WATCHER_STATE_FILE), { recursive: true, mode: 0o700 });
  const tmp = `${WATCHER_STATE_FILE}.tmp-${process.pid}-${Date.now()}`;
  try {
    await writeFile(tmp, JSON.stringify(state, null, 2), { encoding: 'utf8', mode: 0o600 });
    await rename(tmp, WATCHER_STATE_FILE);
    await chmod(WATCHER_STATE_FILE, 0o600);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
}

export async function readWatermark(
  account: string,
  folder: string,
): Promise<Watermark | undefined> {
  const value = (await readState()).watermarks[stateKey(account, folder)];
  if (
    !value ||
    typeof value.uidValidity !== 'string' ||
    !Number.isSafeInteger(value.lastSeenUid) ||
    value.lastSeenUid < 0
  ) {
    return undefined;
  }
  return value;
}

export async function writeWatermark(
  account: string,
  folder: string,
  uidValidity: string,
  lastSeenUid: number,
): Promise<void> {
  await withStateLock(async () => {
    const state = await readState();
    const key = stateKey(account, folder);
    const previous = state.watermarks[key];
    state.watermarks[key] = {
      uidValidity,
      lastSeenUid:
        previous?.uidValidity === uidValidity && Number.isSafeInteger(previous.lastSeenUid)
          ? Math.max(previous.lastSeenUid, lastSeenUid)
          : lastSeenUid,
    };
    await writeState(state);
  });
}

export function resolveBaselineUid(opts: {
  inMemoryLastSeenUid: number;
  stored: Watermark | undefined;
  uidValidity: string | undefined;
  uidNext: number;
}): number {
  const freshBaseline = Math.max(0, opts.uidNext - 1);
  if (!opts.uidValidity) return freshBaseline;
  const candidates = [opts.inMemoryLastSeenUid];
  if (opts.stored?.uidValidity === opts.uidValidity) candidates.push(opts.stored.lastSeenUid);
  const resumeFrom = Math.max(...candidates);
  return resumeFrom > 0 && resumeFrom <= freshBaseline ? resumeFrom : freshBaseline;
}
