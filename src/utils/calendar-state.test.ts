import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

const roots: string[] = [];

async function loadState() {
  const root = await mkdtemp(path.join(tmpdir(), 'imap-wizard-calendar-state-'));
  roots.push(root);
  process.env.XDG_STATE_HOME = path.join(root, 'state');
  vi.resetModules();
  return {
    state: await import('./calendar-state.js'),
    file: path.join(root, 'state', 'email-mcp', 'calendar-processed.json'),
  };
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
  vi.resetModules();
});

describe('calendar state identity', () => {
  it('keeps legacy INBOX keys and loads an existing state file', async () => {
    const { state, file } = await loadState();
    const dir = path.dirname(file);
    const { mkdir, writeFile } = await import('node:fs/promises');
    await mkdir(dir, { recursive: true });
    await writeFile(
      file,
      JSON.stringify({
        processedEmails: {
          Work_Email__42: { processedAt: '2026-01-01T00:00:00.000Z', action: 'event' },
        },
      }),
    );

    expect(await state.isCalendarProcessed('Work Email', '42')).toBe(true);
    await state.markCalendarProcessed('Other Account', '8', 'event', 'Event');
    const saved = JSON.parse(await readFile(file, 'utf8'));
    expect(saved.processedEmails.Other_Account__8).toBeDefined();
  });

  it('separates folders and remembers Message-ID after a move', async () => {
    const { state } = await loadState();
    await state.markCalendarProcessed(
      'Work',
      '42',
      'event',
      'Meet',
      'INBOX',
      '<same@example.test>',
    );

    expect(await state.isCalendarProcessed('Work', '42', 'Archive')).toBe(false);
    expect(await state.isCalendarProcessed('Work', '99', 'Archive', '<same@example.test>')).toBe(
      true,
    );
    expect(
      (await state.getCalendarProcessedEntry('Work', '99', 'Archive', '<same@example.test>'))
        ?.title,
    ).toBe('Meet');
    await state.markCalendarProcessed(
      'Work',
      '42',
      'event',
      'Other',
      'Archive',
      '<other@example.test>',
    );
    expect(
      await state.isCalendarProcessed('Work', '42', 'Archive', '<different@example.test>'),
    ).toBe(true);
  });

  it('keeps distinct external folder and Message-ID values in distinct keys', async () => {
    const { state } = await loadState();
    await state.markCalendarProcessed(
      'Work',
      '42',
      'event',
      undefined,
      'A/B',
      '<id+tag@example.test>',
    );
    await state.markCalendarProcessed(
      'Work',
      '42',
      'event',
      undefined,
      'A_B',
      '<id tag@example.test>',
    );

    const entries = await state.listCalendarProcessed();
    expect(new Set(entries.map(({ key }) => key)).size).toBe(entries.length);
    expect(entries).toHaveLength(4);
  });
});
