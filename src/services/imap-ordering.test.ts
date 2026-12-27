/**
 * list_emails used to slice pages by UID and only then date-sort the slice.
 * A migrated message with a low UID and a recent date therefore landed on the
 * wrong page: page one looked correctly ordered, but the message the user was
 * looking for sat on page four behind months of older mail — or nowhere, if
 * they stopped paging. A per-page sort looks right in every screenshot and is
 * wrong on every mailbox that has ever been migrated.
 *
 * These tests pin the corrected contract: date order spans the WHOLE match
 * set before a page is cut; an explicit uid sort stays reachable; page two
 * continues the ordering instead of restarting it.
 *
 * Upstream: codefuturist/email-mcp#59
 */

import ImapService from './imap.service.js';

interface FakeMsg {
  uid: number;
  internalDate?: Date;
  envelope?: Record<string, unknown>;
  flags?: Set<string>;
  bodyStructure?: unknown;
}

/** UIDs ascend with age here: uid 10 is the OLDEST mail, uid 13 the newest. */
const MAILBOX: FakeMsg[] = [
  { uid: 10, internalDate: new Date('2020-01-01T00:00:00Z') },
  { uid: 11, internalDate: new Date('2019-05-05T00:00:00Z') },
  { uid: 12, internalDate: new Date('2026-08-01T00:00:00Z') },
  { uid: 13, internalDate: new Date('2026-08-20T00:00:00Z') },
];

/** The UIDs a range such as `1,4:6` names. */
function uidsIn(range: string): number[] {
  return range.split(',').flatMap((item) => {
    const [first, last = first] = item.split(':').map(Number);
    return Array.from({ length: last - first + 1 }, (_, i) => first + i);
  });
}

function buildClient() {
  const releaseFn = vi.fn();
  return {
    usable: true,
    capabilities: new Set<string>(),
    getMailboxLock: vi.fn().mockResolvedValue({ release: releaseFn }),
    // A fresh array each time, as a server gives: the service sorts it in place.
    search: vi.fn().mockImplementation(async () => [10, 11, 12, 13]),
    // Two fetch shapes arrive: the cheap {uid, internalDate} pass over the
    // whole range, and the full hydration pass over one page. Distinguish by
    // the requested fields so each test controls exactly what the server says,
    // and honour the requested range like a real server would.
    fetch: vi.fn().mockImplementation((range: string, query: Record<string, unknown>) => {
      const wantsDates = Boolean((query as { internalDate?: boolean }).internalDate);
      const wanted = uidsIn(range);
      return (async function* () {
        for (const msg of MAILBOX) {
          if (!wanted.includes(msg.uid)) continue;
          if (wantsDates) {
            yield { uid: msg.uid, internalDate: msg.internalDate };
          } else {
            yield {
              uid: msg.uid,
              envelope: {
                subject: `msg ${msg.uid}`,
                date: msg.internalDate,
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
}

function buildService(client: ReturnType<typeof buildClient>): ImapService {
  const connections = {
    getImapClient: async () => client,
  };
  return new ImapService(connections as never);
}

describe('list ordering spans pages', () => {
  it('date sort puts the newest message on page 1 even though its UID is high', async () => {
    const svc = buildService(buildClient());

    const page1 = await svc.listEmails('test', { page: 1, pageSize: 2 });
    expect(page1.items.map((m) => m.id)).toEqual(['13', '12']);

    // Page 2 continues the global ordering rather than restarting it.
    const page2 = await svc.listEmails('test', { page: 2, pageSize: 2 });
    expect(page2.items.map((m) => m.id)).toEqual(['10', '11']);
  });

  it('explicit uid sort keeps server-native ascending order across pages', async () => {
    const svc = buildService(buildClient());

    const page1 = await svc.listEmails('test', { page: 1, pageSize: 2, sort: 'uid' });
    expect(page1.items.map((m) => m.id)).toEqual(['10', '11']);

    const page2 = await svc.listEmails('test', { page: 2, pageSize: 2, sort: 'uid' });
    expect(page2.items.map((m) => m.id)).toEqual(['12', '13']);
  });

  it('a low-UID newcomer surfaces on page 1 in date mode', async () => {
    // The migration case from the issue: an old server's mail imported today.
    const client = buildClient();
    MAILBOX.unshift({ uid: 9, internalDate: new Date('2026-08-22T00:00:00Z') });
    client.search.mockResolvedValue([9, 10, 11, 12, 13]);

    const svc = buildService(client);
    const page1 = await svc.listEmails('test', { page: 1, pageSize: 3 });
    expect(page1.items[0].id).toBe('9');
  });

  it('asks for each date once: later pages fetch only the page itself', async () => {
    const client = buildClient();
    const svc = buildService({ ...client, mailbox: { uidValidity: 7n } } as never);
    await svc.listEmails('test', { page: 1, pageSize: 2 });
    client.fetch.mockClear();

    const page2 = await svc.listEmails('test', { page: 2, pageSize: 2 });
    expect(page2.items.map((m) => m.id)).toEqual(['10', '11']);
    expect(client.fetch).toHaveBeenCalledTimes(1);
  });

  it('asks only about mail that arrived since', async () => {
    const client = buildClient();
    const svc = buildService({ ...client, mailbox: { uidValidity: 7n } } as never);
    client.search.mockResolvedValueOnce([10, 11, 12]);
    await svc.listEmails('test', {});
    client.fetch.mockClear();

    const page = await svc.listEmails('test', {});
    expect(page.items.map((m) => m.id)).toEqual(['13', '12', '10', '11']);
    expect(client.fetch.mock.calls[0][0]).toBe('13');
  });

  it('forgets a mailbox whose UIDVALIDITY changed', async () => {
    const client = buildClient();
    const mailbox = { uidValidity: 7n };
    const svc = buildService({ ...client, mailbox } as never);
    await svc.listEmails('test', {});
    mailbox.uidValidity = 8n;
    client.fetch.mockClear();

    await svc.listEmails('test', {});
    expect(client.fetch.mock.calls[0][0]).toBe('10:13');
  });

  it('starts again on a new connection, even with the same UIDVALIDITY', async () => {
    const first = buildClient();
    const second = buildClient();
    const current = { client: { ...first, mailbox: { uidValidity: 1n } } };
    const svc = new ImapService({ getImapClient: async () => current.client } as never);
    await svc.listEmails('test', {});
    current.client = { ...second, mailbox: { uidValidity: 1n } };
    await svc.listEmails('test', {});
    expect(second.fetch.mock.calls[0][0]).toBe('10:13');
  });

  it('does not take a flag update during the scan for a message without attachments', async () => {
    const client = buildClient();
    const structure = {
      type: 'application/pdf',
      disposition: 'attachment',
      dispositionParameters: { filename: 'a.pdf' },
    };
    const hydrate = client.fetch.getMockImplementation();
    client.fetch.mockImplementation((range: string, query: Record<string, unknown>) => {
      if (query.envelope || query.internalDate) return hydrate?.(range, query);
      return (async function* () {
        yield { uid: 12, bodyStructure: structure };
        yield { uid: 13, bodyStructure: { type: 'text/plain' } };
        yield { uid: 12, flags: new Set(['\\Seen']) };
      })();
    });
    const svc = buildService({ ...client, mailbox: { uidValidity: 7n } } as never);
    const ids = async () =>
      (await svc.listEmails('test', { hasAttachment: true })).items.map((m) => m.id);
    expect(await ids()).toEqual(['12']);
    expect(await ids()).toEqual(['12']);
  });
});
