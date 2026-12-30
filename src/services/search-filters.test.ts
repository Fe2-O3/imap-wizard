/**
 * A filter the server never sees is worse than an error: the answer holds
 * every message and looks filtered.
 *
 * Adapted from Mailoo (https://github.com/Bitfloo/mailoo, commits d27efc6 and
 * 336b7db), Copyright (c) 2026 Bitfloo, LGPL-3.0-or-later.
 */

import ImapService from './imap.service.js';

function setup() {
  const search = vi.fn().mockResolvedValue([]);
  const getImapClient = vi.fn(async () => ({
    usable: true,
    capabilities: new Set<string>(),
    getMailboxLock: vi.fn().mockResolvedValue({ release: vi.fn() }),
    search,
  }));
  return { service: new ImapService({ getImapClient } as never), search, getImapClient };
}

describe('list_emails date filters', () => {
  it.each(['31.12.2020', 'today-7', 'yesterday', '2026-02-30', '12/31/2026'])(
    'refuses %s before connecting',
    async (since) => {
      const { service, getImapClient } = setup();
      await expect(service.listEmails('a', { since })).rejects.toThrow(/since must be an ISO 8601/);
      await expect(service.listEmails('a', { before: since })).rejects.toThrow(/before must be/);
      expect(getImapClient).not.toHaveBeenCalled();
    },
  );

  it.each([
    '2026-10-01',
    '2026-10-01T08:30:00Z',
    '2026-10-01T08:30:00.123Z',
    '2026-10-01T08:30:00+02:00',
    '2026-10-01T08:30:00',
    '2026-10-01T08:30',
  ])('accepts %s', async (since) => {
    const { service, search } = setup();
    await service.listEmails('a', { since });
    expect(search.mock.calls[0]?.[0]).toEqual({ since: new Date(since) });
  });

  it('takes an empty string as no filter', async () => {
    const { service, search } = setup();
    await service.listEmails('a', { since: '', before: '' });
    expect(search.mock.calls[0]?.[0]).toEqual({});
  });
});

describe('search_emails size filters', () => {
  it.each([
    [{ largerThan: 0.1 }, { larger: 102 }],
    [{ smallerThan: 0.1 }, { smaller: 103 }],
    [{ smallerThan: 0 }, { smaller: 1 }],
    [{ largerThan: -5 }, { larger: 0 }],
    [
      { largerThan: 10, smallerThan: 20 },
      { larger: 10_240, smaller: 20_480 },
    ],
  ])('sends %j as whole bytes', async (options, expected) => {
    const { service, search } = setup();
    await service.searchEmails('a', '', options);
    expect(search.mock.calls[0]?.[0]).toEqual(expected);
  });

  it('refuses a size that is not a usable number', async () => {
    const { service, search } = setup();
    await expect(service.searchEmails('a', '', { largerThan: 1e300 })).rejects.toThrow(
      /larger_than must be a size in KB/,
    );
    expect(search).not.toHaveBeenCalled();
  });
});

// From codefuturist/email-mcp 480df07.
describe('search_emails criteria', () => {
  it('refuses a call with no query and no filter, before connecting', async () => {
    const { service, getImapClient } = setup();
    await expect(service.searchEmails('a', '')).rejects.toThrow(/needs a query or at least one/);
    await expect(service.searchEmails('a', '', { from: '', preview: true })).rejects.toThrow(
      /Use list_emails/,
    );
    expect(getImapClient).not.toHaveBeenCalled();
  });

  it('combines the sender and date filters with the query', async () => {
    const { service, search } = setup();
    await service.searchEmails('a', 'invoice', {
      from: 'billing@example.invalid',
      since: '2026-10-01',
      before: '2026-11-01',
      sentSince: '2026-09-30',
      sentBefore: '2026-10-31',
    });
    expect(search.mock.calls[0]?.[0]).toEqual({
      or: [{ subject: 'invoice' }, { from: 'invoice' }, { body: 'invoice' }],
      from: 'billing@example.invalid',
      since: new Date('2026-10-01'),
      before: new Date('2026-11-01'),
      sentSince: new Date('2026-09-30'),
      sentBefore: new Date('2026-10-31'),
    });
  });

  it('names the date it cannot read', async () => {
    const { service } = setup();
    await expect(service.searchEmails('a', 'x', { sentBefore: '31.12.2020' })).rejects.toThrow(
      /sent_before must be an ISO 8601/,
    );
  });

  it.each([{ hasAttachment: false }, { answered: false }, { from: 'x' }])(
    'takes %j on its own as enough',
    async (options) => {
      const { service, search } = setup();
      await service.searchEmails('a', '', options);
      expect(search).toHaveBeenCalledTimes(1);
    },
  );
});
