/**
 * Mail that arrived in the same second listed oldest first inside a
 * newest-first page, and a row whose Date header disagreed with its arrival
 * time jumped out of place. A page now comes back in the order it was cut in.
 */

import ImapService from './imap.service.js';

interface FakeMsg {
  uid: number;
  internalDate: Date;
  /** The Date header, when it differs from the arrival time. */
  headerDate?: Date;
}

function uidsIn(range: string): number[] {
  return range.split(',').flatMap((item) => {
    const [first, last = first] = item.split(':').map(Number);
    return Array.from({ length: last - first + 1 }, (_, i) => first + i);
  });
}

function buildService(mailbox: FakeMsg[]): ImapService {
  const client = {
    usable: true,
    capabilities: new Set<string>(),
    getMailboxLock: vi.fn().mockResolvedValue({ release: vi.fn() }),
    search: vi.fn().mockImplementation(async () => mailbox.map((msg) => msg.uid)),
    fetch: vi.fn().mockImplementation((range: string, query: { internalDate?: boolean }) => {
      const wanted = uidsIn(range);
      return (async function* () {
        // Ascending UID order, as a server answers whatever order was asked for.
        for (const msg of [...mailbox].sort((a, b) => a.uid - b.uid)) {
          if (!wanted.includes(msg.uid)) continue;
          if (query.internalDate) {
            yield { uid: msg.uid, internalDate: msg.internalDate };
          } else {
            yield {
              uid: msg.uid,
              envelope: {
                subject: `msg ${msg.uid}`,
                date: msg.headerDate ?? msg.internalDate,
                from: [{ name: '', address: 'a@example.invalid' }],
                to: [{ name: '', address: 'b@example.invalid' }],
              },
              flags: new Set<string>(),
              bodyStructure: undefined,
            };
          }
        }
      })();
    }),
  };
  return new ImapService({ getImapClient: async () => client } as never);
}

const second = new Date('2026-12-30T20:59:38Z');

describe('order inside a page', () => {
  it('lists same-second mail newest UID first, on every page', async () => {
    const svc = buildService([
      { uid: 1, internalDate: new Date('2026-12-30T20:59:00Z') },
      { uid: 2, internalDate: second },
      { uid: 3, internalDate: second },
      { uid: 4, internalDate: second },
      { uid: 5, internalDate: second },
    ]);
    const page1 = await svc.listEmails('test', { page: 1, pageSize: 3 });
    expect(page1.items.map((m) => m.id)).toEqual(['5', '4', '3']);
    const page2 = await svc.listEmails('test', { page: 2, pageSize: 3 });
    expect(page2.items.map((m) => m.id)).toEqual(['2', '1']);
  });

  it('keeps arrival order when a Date header claims another time', async () => {
    const svc = buildService([
      { uid: 1, internalDate: new Date('2026-12-01T00:00:00Z') },
      // Arrived last, but its sender's clock says 2019.
      {
        uid: 2,
        internalDate: new Date('2026-12-03T00:00:00Z'),
        headerDate: new Date('2019-01-01T00:00:00Z'),
      },
      { uid: 3, internalDate: new Date('2026-12-02T00:00:00Z') },
    ]);
    const page = await svc.listEmails('test', { page: 1, pageSize: 10 });
    expect(page.items.map((m) => m.id)).toEqual(['2', '3', '1']);
  });

  it('search results follow the same rule', async () => {
    const svc = buildService([
      { uid: 7, internalDate: second },
      { uid: 8, internalDate: second },
      { uid: 9, internalDate: second },
    ]);
    const page = await svc.searchEmails('test', 'msg', { page: 1, pageSize: 10 });
    expect(page.items.map((m) => m.id)).toEqual(['9', '8', '7']);
  });
});
