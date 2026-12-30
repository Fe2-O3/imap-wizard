/**
 * Opt-in body preview in list_emails / search_emails.
 *
 * Ported from codefuturist/email-mcp dbea7ec and ec5330a. The contract: no
 * preview and no extra bytes unless asked; a crafted body never fails the page.
 */

import ImapService from './imap.service.js';

const SINGLE = { type: 'text/plain', encoding: '7bit', parameters: { charset: 'utf-8' } };
const NESTED = {
  type: 'multipart/mixed',
  childNodes: [
    {
      part: '1',
      type: 'multipart/alternative',
      childNodes: [{ part: '1.1', type: 'text/plain', encoding: '7bit' }],
    },
  ],
};

function buildClient(bodies: Record<number, string>) {
  const queries: Record<string, unknown>[] = [];
  const client = {
    usable: true,
    capabilities: new Set<string>(),
    getMailboxLock: vi.fn().mockResolvedValue({ release: vi.fn() }),
    search: vi.fn().mockResolvedValue([1, 2]),
    fetch: vi.fn().mockImplementation((range: string, query: Record<string, unknown>) => {
      queries.push(query);
      const wanted = range.split(',').map(Number);
      const key = (query.bodyParts as { key: string }[] | undefined)?.[0]?.key;
      return (async function* () {
        for (const uid of wanted) {
          if (query.internalDate) {
            yield { uid, internalDate: new Date(2026, 0, uid) };
            continue;
          }
          const msg: Record<string, unknown> = {
            uid,
            envelope: {
              subject: `m${uid}`,
              date: new Date(2026, 0, uid),
              from: [{ address: 'a@example.invalid' }],
              to: [{ address: 'b@example.invalid' }],
            },
            flags: new Set<string>(),
            bodyStructure: uid === 2 ? NESTED : SINGLE,
          };
          if (key && ((key === '1' && uid === 1) || (key === '1.1' && uid === 2))) {
            msg.bodyParts = new Map([[key, Buffer.from(bodies[uid])]]);
          } else if (key === '1') {
            msg.bodyParts = new Map(); // the server has nothing usable at 1
          }
          yield msg;
        }
      })();
    }),
  };
  return { client, queries };
}

const service = (client: unknown) =>
  new ImapService({ getImapClient: async () => client } as never);

describe('list/search preview', () => {
  it('is off by default: no body bytes requested, no preview returned', async () => {
    const { client, queries } = buildClient({ 1: 'Hello there', 2: 'Nested text' });
    const res = await service(client).listEmails('a', {});
    expect(queries.some((q) => 'bodyParts' in q)).toBe(false);
    expect(res.items.every((m) => m.preview === undefined)).toBe(true);
  });

  it('returns previews when asked, including text nested at section 1.1', async () => {
    const { client } = buildClient({ 1: 'Hello there', 2: 'Nested text' });
    const res = await service(client).listEmails('a', { preview: true });
    const byId = Object.fromEntries(res.items.map((m) => [m.id, m.preview]));
    expect(byId).toEqual({ '1': 'Hello there', '2': 'Nested text' });
  });

  it('works for search_emails too', async () => {
    const { client } = buildClient({ 1: 'Hello there', 2: 'Nested text' });
    const res = await service(client).searchEmails('a', 'text', { preview: true });
    expect(res.items.map((m) => m.preview).sort()).toEqual(['Hello there', 'Nested text']);
  });

  it('a crafted entity in one body does not fail the listing page', async () => {
    const { client } = buildClient({ 1: 'Look &#99999999999999; &#xD800; ok', 2: 'Fine' });
    const res = await service(client).listEmails('a', { preview: true });
    expect(res.items).toHaveLength(2);
    expect(res.items.find((m) => m.id === '2')?.preview).toBe('Fine');
  });
});
