import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

const roots: string[] = [];

async function loadState() {
  const root = await mkdtemp(path.join(tmpdir(), 'imap-wizard-calendar-state-'));
  roots.push(root);
  vi.stubEnv('XDG_STATE_HOME', root);
  vi.resetModules();
  const { calendarProcessedEntry, listCalendarProcessed, markCalendarProcessed } = await import(
    './calendar-state.js'
  );
  return {
    entry: calendarProcessedEntry,
    list: listCalendarProcessed,
    mark: markCalendarProcessed,
    file: path.join(root, 'email-mcp', 'calendar-processed.json'),
  };
}

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.resetModules();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('calendar state', () => {
  it.each(['INBOX', 'Inbox'])(
    'finds what an earlier version wrote for an email in %s, and keeps writing the same key',
    async (mailbox) => {
      const { entry, mark, file } = await loadState();
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(
        file,
        JSON.stringify({
          processedEmails: {
            Work_Email__42: { processedAt: '2026-01-01T00:00:00.000Z', action: 'event' },
          },
        }),
      );

      expect(await entry({ account: 'Work Email', mailbox, id: '42' })).toBeDefined();
      await mark({ account: 'Work Email', mailbox, id: '43' }, 'event');
      const saved = JSON.parse(await readFile(file, 'utf8'));
      expect(Object.keys(saved.processedEmails)).toEqual(['Work_Email__42', 'Work_Email__43']);
    },
  );

  it('tells emails with the same number in two folders apart', async () => {
    const { entry, mark } = await loadState();
    await mark({ account: 'Work', mailbox: 'INBOX', id: '42' }, 'event');
    expect(await entry({ account: 'Work', mailbox: 'Archive', id: '42' })).toBeUndefined();
    await mark({ account: 'Work', mailbox: 'Archive', id: '42' }, 'event');
    expect(await entry({ account: 'Work', mailbox: 'Archive', id: '42' })).toBeDefined();
  });

  it('knows an email again after it moved to another folder', async () => {
    const { entry, mark } = await loadState();
    const messageId = '<same@example.test>';
    await mark({ account: 'Work', mailbox: 'INBOX', id: '42', messageId }, 'event', 'Meet');
    expect(await entry({ account: 'Work', mailbox: 'Archive', id: '7', messageId })).toMatchObject({
      title: 'Meet',
    });
    expect(
      await entry({ account: 'Home', mailbox: 'Archive', id: '7', messageId }),
    ).toBeUndefined();
  });

  it('never gives two folder names or Message-IDs the same key', async () => {
    const { list, mark } = await loadState();
    const odd = ['A/B', 'A_B', 'A","B', 'A B'];
    for (const name of odd) {
      await mark({ account: 'Work', mailbox: name, id: '42', messageId: `<${name}>` }, 'event');
    }
    expect(await list()).toHaveLength(odd.length * 2);
  });
});
