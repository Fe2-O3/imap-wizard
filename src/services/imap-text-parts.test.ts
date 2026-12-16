/**
 * Body reading: every text part counts.
 *
 * Ported from codefuturist/email-mcp f9977eb. A multipart/mixed message with
 * text either side of an inline image (Apple Mail) used to show only the first
 * chunk. (format=flowed needs no port: ImapFlow's download() already unwraps it.)
 */

import ImapService from './imap.service.js';

function buildService(bodyStructure: unknown, parts: Record<string, string>) {
  const client = {
    usable: true,
    capabilities: new Set<string>(),
    getMailboxLock: vi.fn().mockResolvedValue({ release: vi.fn() }),
    fetchOne: vi.fn().mockResolvedValue({
      uid: 42,
      envelope: { subject: 'S', messageId: '<a@b>' },
      flags: [],
      bodyStructure,
      headers: Buffer.from('Subject: S\r\n\r\n', 'utf-8'),
    }),
    download: vi.fn().mockImplementation(async (_uid: string, path: string) => ({
      content: (async function* () {
        yield Buffer.from(parts[path] ?? '', 'utf-8');
      })(),
    })),
  };
  return { service: new ImapService({ getImapClient: async () => client } as never), client };
}

describe('getEmail reads every text part', () => {
  const photo = {
    type: 'multipart/mixed',
    childNodes: [
      { part: '1', type: 'text/plain', size: 40 },
      {
        part: '2',
        type: 'image/jpeg',
        size: 90_000,
        disposition: 'inline',
        parameters: { name: 'p.jpg' },
      },
      { part: '3', type: 'text/plain', size: 120 },
    ],
  };

  it('keeps the text after an inline image', async () => {
    const { service, client } = buildService(photo, {
      '1': 'Here it is:',
      '3': 'Taken last week.',
    });
    const email = await service.getEmail('test', '42', 'INBOX');
    expect(email.bodyText).toBe('Here it is:\n\nTaken last week.');
    expect(client.download.mock.calls.map((c) => c[1])).toEqual(['1', '3']);
    expect(email.bodyIncomplete).toBeUndefined();
  });

  it('joins every html part too', async () => {
    const structure = {
      type: 'multipart/mixed',
      childNodes: [
        { part: '1', type: 'text/html', size: 900 },
        { part: '2', type: 'text/html', size: 1200 },
      ],
    };
    const { service } = buildService(structure, { '1': '<p>one</p>', '2': '<p>two</p>' });
    const email = await service.getEmail('test', '42', 'INBOX');
    expect(email.bodyHtml).toBe('<p>one</p>\n\n<p>two</p>');
  });

  it('flags the message incomplete when one of the parts cannot be read', async () => {
    const { service, client } = buildService(photo, { '1': 'Here it is:' });
    client.download.mockImplementation(async (_u: string, path: string) => {
      if (path === '3') throw new Error('no such part');
      return {
        content: (async function* () {
          yield Buffer.from('Here it is:');
        })(),
      };
    });
    const email = await service.getEmail('test', '42', 'INBOX');
    expect(email.bodyText).toBe('Here it is:');
    expect(email.bodyIncomplete).toBe(true);
  });
});

describe('getEmail caps the text parts it downloads', () => {
  it('downloads at most 20 parts of a group and flags the body incomplete', async () => {
    const childNodes = Array.from({ length: 500 }, (_, i) => ({
      part: String(i + 1),
      type: 'text/plain',
      size: 5,
    }));
    const parts = Object.fromEntries(childNodes.map((c) => [c.part, `p${c.part}`]));
    const { service, client } = buildService({ type: 'multipart/mixed', childNodes }, parts);
    const email = await service.getEmail('test', '42', 'INBOX');
    expect(client.download).toHaveBeenCalledTimes(20);
    expect(email.bodyText?.startsWith('p1\n\np2')).toBe(true);
    expect(email.bodyIncomplete).toBe(true);
  });

  it('stops downloading once the byte budget is spent', async () => {
    const childNodes = [1, 2, 3, 4].map((n) => ({
      part: String(n),
      type: 'text/plain',
      size: 3_000_000,
    }));
    const big = 'x'.repeat(3_000_000);
    const { service, client } = buildService(
      { type: 'multipart/mixed', childNodes },
      { '1': big, '2': big, '3': big, '4': big },
    );
    const email = await service.getEmail('test', '42', 'INBOX');
    expect(client.download).toHaveBeenCalledTimes(2);
    expect(email.bodyIncomplete).toBe(true);
  });
});

describe('getEmail ignores text inside attached messages', () => {
  const forwarded = {
    type: 'multipart/mixed',
    childNodes: [
      { part: '1', type: 'text/plain', size: 20 },
      {
        part: '2',
        type: 'message/rfc822',
        size: 500,
        disposition: 'attachment',
        childNodes: [
          { part: '2.1', type: 'text/plain', size: 30 },
          { part: '2.2', type: 'text/html', size: 60 },
        ],
      },
    ],
  };

  it('reads only the outer body of a forwarded-as-attachment message', async () => {
    const { service, client } = buildService(forwarded, {
      '1': 'See attached.',
      '2.1': 'ORIGINAL TEXT',
      '2.2': '<p>ORIGINAL HTML</p>',
    });
    const email = await service.getEmail('test', '42', 'INBOX');
    expect(email.bodyText).toBe('See attached.');
    expect(email.bodyHtml).toBeUndefined();
    expect(client.download.mock.calls.map((c) => c[1])).toEqual(['1']);
  });

  it('skips an embedded message/rfc822 even without an attachment disposition', async () => {
    const structure = {
      type: 'multipart/mixed',
      childNodes: [
        { part: '1', type: 'text/plain', size: 20 },
        {
          part: '2',
          type: 'message/rfc822',
          size: 500,
          childNodes: [{ part: '2.1', type: 'text/plain', size: 30 }],
        },
      ],
    };
    const { service } = buildService(structure, { '1': 'Outer.', '2.1': 'Inner.' });
    const email = await service.getEmail('test', '42', 'INBOX');
    expect(email.bodyText).toBe('Outer.');
  });
});
