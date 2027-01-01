import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

import { WATCHER_STATE_FILE } from '../config/xdg.js';
import { readWatermark, writeWatermark } from './watcher-state.js';

describe('watcher state file', () => {
  beforeEach(async () => {
    await rm(WATCHER_STATE_FILE, { force: true });
    await mkdir(dirname(WATCHER_STATE_FILE), { recursive: true });
  });

  it('is private to the owner', async () => {
    await writeWatermark('work', 'INBOX', { uidValidity: '9', lastSeenUid: 10 });
    expect((await stat(WATCHER_STATE_FILE)).mode & 0o777).toBe(0o600);
  });

  it('never moves a mark backward, unless the folder was renumbered', async () => {
    await writeWatermark('work', 'INBOX', { uidValidity: '9', lastSeenUid: 10 });
    await writeWatermark('work', 'INBOX', { uidValidity: '9', lastSeenUid: 7 });
    expect(await readWatermark('work', 'INBOX')).toEqual({ uidValidity: '9', lastSeenUid: 10 });
    await writeWatermark('work', 'INBOX', { uidValidity: '10', lastSeenUid: 7 });
    expect(await readWatermark('work', 'INBOX')).toEqual({ uidValidity: '10', lastSeenUid: 7 });
  });

  it('keeps every mark when many folders are saved at once', async () => {
    const folders = Array.from({ length: 30 }, (_, i) => `f${i}`);
    await Promise.all(
      folders.map((folder) => writeWatermark('work', folder, { uidValidity: '1', lastSeenUid: 1 })),
    );
    const { watermarks } = JSON.parse(await readFile(WATCHER_STATE_FILE, 'utf8'));
    expect(Object.keys(watermarks)).toHaveLength(30);
  });

  it.each([
    '{broken',
    'null',
    '[]',
    '{"watermarks":{"[\\"work\\",\\"INBOX\\"]":{"lastSeenUid":"x"}}}',
  ])('reads a missing or damaged file as empty, and can write it again (%s)', async (content) => {
    expect(await readWatermark('work', 'INBOX')).toBeUndefined();
    await writeFile(WATCHER_STATE_FILE, content);
    expect(await readWatermark('work', 'INBOX')).toBeUndefined();
    await writeWatermark('work', 'INBOX', { uidValidity: '1', lastSeenUid: 3 });
    expect(await readWatermark('work', 'INBOX')).toEqual({ uidValidity: '1', lastSeenUid: 3 });
  });
});
