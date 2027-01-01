// Adapted from email-mcp (https://github.com/codefuturist/email-mcp), commit c5b095b, LGPL-3.0-or-later.
/**
 * The last email the watcher handed on, per account and folder, so that a
 * restart goes on from there instead of from "now".
 */

import { readFile } from 'node:fs/promises';

import { WATCHER_STATE_FILE } from '../config/xdg.js';
import { withStateLock, writeStateFile } from './state-file.js';

export interface Watermark {
  /** UIDs mean something only together with the UIDVALIDITY they were read under. */
  uidValidity: string;
  lastSeenUid: number;
}

type Watermarks = Record<string, Watermark>;

const stateKey = (account: string, folder: string): string => JSON.stringify([account, folder]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isWatermark(value: unknown): value is Watermark {
  return (
    isRecord(value) &&
    typeof value.uidValidity === 'string' &&
    Number.isSafeInteger(value.lastSeenUid) &&
    (value.lastSeenUid as number) >= 0
  );
}

/** A missing or damaged file counts as empty: the watcher then starts from "now", as it used to. */
async function readWatermarks(): Promise<Watermarks> {
  try {
    const parsed: unknown = JSON.parse(await readFile(WATCHER_STATE_FILE, 'utf8'));
    const all = isRecord(parsed) && isRecord(parsed.watermarks) ? parsed.watermarks : {};
    return Object.fromEntries(
      Object.entries(all).filter((entry): entry is [string, Watermark] => isWatermark(entry[1])),
    );
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT' || err instanceof SyntaxError) return {};
    throw err;
  }
}

export async function readWatermark(
  account: string,
  folder: string,
): Promise<Watermark | undefined> {
  return (await readWatermarks())[stateKey(account, folder)];
}

/** Never moves a folder's mark backward, unless the folder was renumbered. */
export async function writeWatermark(
  account: string,
  folder: string,
  mark: Watermark,
): Promise<void> {
  await withStateLock(WATCHER_STATE_FILE, async () => {
    const watermarks = await readWatermarks();
    const key = stateKey(account, folder);
    const saved = watermarks[key];
    if (saved?.uidValidity === mark.uidValidity && saved.lastSeenUid >= mark.lastSeenUid) return;
    watermarks[key] = mark;
    await writeStateFile(WATCHER_STATE_FILE, { watermarks });
  });
}
