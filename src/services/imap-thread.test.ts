/**
 * Opening a thread cost about five commands per message: three header searches
 * for every Message-ID in the chain and two fetches for every body. On an 80 ms
 * link a 30-message thread took 15 seconds. These tests pin the batching, and
 * that a server which refuses a combined search still gets a full thread.
 */

import ImapService from './imap.service.js';

type Term = { header: Record<string, string> };
type Query = Term | { or: Term[] };

const id = (n: number) => `<m${n}@x>`;

/** A chain of `size` replies: message n (UID n) answers every message before it. */
function buildThread(size: number, options: { refuseOr?: boolean; uidValidity?: bigint } = {}) {
  const matches = (uid: number, { header }: Term) => {
    const [[name, value]] = Object.entries(header);
    const n = Number(/\d+/.exec(value)?.[0]);
    if (name === 'Message-ID') return uid === n;
    if (name === 'In-Reply-To') return uid === n + 1;
    return n < uid;
  };
  const uids = Array.from({ length: size }, (_, i) => i + 1);
  const refsOf = (uid: number) =>
    uids
      .filter((n) => n < uid)
      .map(id)
      .join(' ');
  const message = (uid: number) => ({
    uid,
    envelope: {
      subject: 'S',
      date: new Date(uid * 60_000),
      messageId: id(uid),
      inReplyTo: uid > 1 ? id(uid - 1) : undefined,
    },
    flags: new Set(['\\Seen']),
    bodyStructure: { type: 'text/plain', size: 5 },
    headers: Buffer.from(`References: ${refsOf(uid)}\r\n\r\n`, 'utf-8'),
  });
  const client = {
    usable: true,
    capabilities: new Set<string>(),
    mailbox: { uidValidity: options.uidValidity ?? 7n },
    getMailboxLock: vi.fn().mockResolvedValue({ release: vi.fn() }),
    search: vi.fn(async (query: Query) => {
      if ('or' in query && options.refuseOr) return false;
      const terms = 'or' in query ? query.or : [query];
      return uids.filter((uid) => terms.some((term) => matches(uid, term)));
    }),
    fetchOne: vi.fn(async (uid: string) => message(Number(uid))),
    fetch: vi.fn((range: string) =>
      (async function* () {
        for (const uid of range.split(',').map(Number)) yield message(uid);
      })(),
    ),
    download: vi.fn(async (uid: string) => ({
      content: (async function* () {
        yield Buffer.from(`body ${uid}`, 'utf-8');
      })(),
    })),
  };
  const service = new ImapService({ getImapClient: async () => client } as never);
  return { client, service };
}

describe('getThread', () => {
  it('finds a 30-message thread in a handful of searches', async () => {
    const { client, service } = buildThread(30);
    const thread = await service.getThread('a', id(30));
    expect(thread.messages.map((m) => m.bodyText)).toHaveLength(30);
    expect(thread.messages.every((m) => m.bodyText === `body ${m.id}`)).toBe(true);
    // 1 for the message itself, 1 for its parent, 2 for the 28 other Message-IDs, 3 for the
    // 60 reply terms.
    expect(client.search).toHaveBeenCalledTimes(7);
    expect(client.download).toHaveBeenCalledTimes(30);
  });

  it('reads the chain from the References header without fetching the message source', async () => {
    const { client, service } = buildThread(3);
    await service.getThread('a', id(3));
    const query = (client.fetchOne.mock.calls[0] as unknown[])[1];
    expect(query).toEqual({ uid: true, envelope: true, headers: ['references'] });
  });

  it('still finds every message when the server refuses combined searches', async () => {
    const { service } = buildThread(5, { refuseOr: true });
    const thread = await service.getThread('a', id(5));
    expect(thread.messages.map((m) => m.id)).toEqual(['1', '2', '3', '4', '5']);
  });

  it('fails when the connection drops, instead of returning part of a thread', async () => {
    const { client, service } = buildThread(3);
    client.search
      .mockResolvedValueOnce([3])
      .mockRejectedValue(Object.assign(new Error('closed'), { code: 'NoConnection' }));
    await expect(service.getThread('a', id(3))).rejects.toThrow('closed');
  });

  it('caps a long thread at 50, keeping the messages the chain names', async () => {
    const { service } = buildThread(60);
    const thread = await service.getThread('a', id(40));
    expect(thread.messageCount).toBe(50);
    expect(thread.truncated).toBe(true);
    const got = new Set(thread.messages.map((m) => Number(m.id)));
    expect(Array.from({ length: 40 }, (_, i) => i + 1).every((n) => got.has(n))).toBe(true);
  });

  it('does not mark a complete 50-message thread as incomplete', async () => {
    const { service } = buildThread(50);
    const thread = await service.getThread('a', id(50));
    expect(thread.messageCount).toBe(50);
    expect(thread.truncated).toBe(false);
  });

  it('follows at most 100 ids and keeps the newest references after the parent', async () => {
    const { client, service } = buildThread(150);
    await service.getThread('a', id(150));
    const searchedIds = client.search.mock.calls.flatMap(([query]) => {
      const terms = 'or' in query ? query.or : [query];
      return terms.flatMap((term) =>
        Object.entries(term.header)
          .filter(([name]) => name === 'Message-ID')
          .map(([, value]) => value),
      );
    });
    expect(searchedIds.filter((searched) => searched !== id(150))).toHaveLength(99);
    expect(searchedIds).toContain(id(149));
    expect(searchedIds).toContain(id(51));
    expect(searchedIds).not.toContain(id(50));
    const thread = await service.getThread('a', id(150));
    expect(thread.truncated).toBe(true);
  });

  it('takes bodies from the body cache, and flags from the server', async () => {
    const { client, service } = buildThread(4);
    const rows = new Map<number, unknown>();
    service.attachBodyCache(
      {
        get: (_a: string, _m: string, uid: number) => rows.get(uid),
        put: (_a: string, _m: string, uid: number, _v: string, bundle: unknown) => {
          rows.set(uid, bundle);
        },
        forget: vi.fn(),
        getOffline: vi.fn(),
      } as never,
      { offlineReads: false },
    );
    const first = await service.getThread('a', id(4));
    const again = await service.getThread('a', id(4));
    expect(client.download).toHaveBeenCalledTimes(4);
    expect(again).toEqual(first);
    expect(again.messages.every((m) => m.seen)).toBe(true);
  });

  it('keeps the message asked for and its parent when a junk reference matches everything', async () => {
    const { client, service } = buildThread(200);
    const real = client.search.getMockImplementation();
    client.fetchOne.mockImplementation(
      async (uid: string) =>
        ({
          uid: Number(uid),
          envelope: { inReplyTo: id(199) },
          headers: Buffer.from('References: <\r\n\r\n', 'utf-8'),
        }) as never,
    );
    client.search.mockImplementation(async (query: Query) => {
      const terms = 'or' in query ? query.or : [query];
      const junk = terms.some((term) => Object.values(term.header)[0] === '<');
      return junk ? Array.from({ length: 200 }, (_, i) => i + 1) : (real?.(query) ?? []);
    });
    const thread = await service.getThread('a', id(200));
    expect(thread.messageCount).toBe(50);
    expect(thread.messages.map((m) => m.id)).toEqual(expect.arrayContaining(['199', '200']));
  });

  it('ignores flag updates for other messages, and never caches one as a blank message', async () => {
    const { client, service } = buildThread(2);
    const rows = client.fetch.getMockImplementation();
    client.fetch.mockImplementation((range: string) =>
      (async function* () {
        yield { uid: 1, flags: new Set(['\\Flagged']) } as never;
        yield { uid: 99, flags: new Set(['\\Seen']) } as never;
        if (rows) yield* rows(range);
      })(),
    );
    const put = vi.fn();
    service.attachBodyCache(
      { get: () => undefined, put, forget: vi.fn(), getOffline: vi.fn() } as never,
      { offlineReads: false },
    );
    const thread = await service.getThread('a', id(2));
    expect(thread.messages.map((m) => m.bodyText)).toEqual(['body 1', 'body 2']);
    expect(put.mock.calls.map(([, , uid]) => uid).sort()).toEqual([1, 2]);
  });
});
