/**
 * save_draft on a mailbox with no Drafts folder used to fail with the server's
 * "[TRYCREATE] No such folder". It now makes the folder, as a mail app does.
 */

import ImapService from './imap.service.js';

interface Folder {
  path: string;
  specialUse?: string;
  delimiter?: string;
}

function buildService(folders: Folder[], appendErrors: unknown[] = []) {
  const queue = [...appendErrors];
  const append = vi.fn().mockImplementation(async () => {
    const next = queue.shift();
    if (next) throw next;
    return { uid: 7 };
  });
  const mailboxCreate = vi.fn().mockResolvedValue({ created: true });
  const client = {
    usable: true,
    list: vi.fn().mockResolvedValue(folders),
    append,
    mailboxCreate,
  };
  const service = new ImapService({
    getImapClient: async () => client,
    getAccount: () => ({ email: 'me@example.test', smtp: { host: 'smtp.example.test' } }),
  } as never);
  return { service, append, mailboxCreate };
}

const draft = { to: ['bob@example.test'], subject: 'Hi', body: 'x' };
const tryCreate = (): Error =>
  Object.assign(new Error('Command failed'), {
    response: '7 NO [TRYCREATE] APPEND failed. No such folder : Drafts',
  });

describe('saveDraft when the Drafts folder is missing', () => {
  it('creates "Drafts" first when the server lists no drafts folder, and says so', async () => {
    const { service, append, mailboxCreate } = buildService([{ path: 'INBOX' }]);
    const result = await service.saveDraft('acct', draft);
    expect(mailboxCreate).toHaveBeenCalledWith('Drafts');
    expect(mailboxCreate.mock.invocationCallOrder[0]).toBeLessThan(
      append.mock.invocationCallOrder[0] ?? 0,
    );
    expect(result).toEqual({ id: 7, mailbox: 'Drafts', created: true });
  });

  it('creates nothing when a drafts folder exists', async () => {
    const { service, mailboxCreate } = buildService([{ path: 'Drafts', specialUse: '\\Drafts' }]);
    const result = await service.saveDraft('acct', draft);
    expect(mailboxCreate).not.toHaveBeenCalled();
    expect(result).toEqual({ id: 7, mailbox: 'Drafts' });
  });

  it('uses a folder named Drafts that has no special-use mark, as send_draft does', async () => {
    const { service, append, mailboxCreate } = buildService([
      { path: 'INBOX' },
      { path: 'INBOX.Drafts', delimiter: '.' },
    ]);
    const result = await service.saveDraft('acct', draft);
    expect(mailboxCreate).not.toHaveBeenCalled();
    expect(append.mock.calls[0]?.[0]).toBe('INBOX.Drafts');
    expect(result.mailbox).toBe('INBOX.Drafts');
  });

  it('on [TRYCREATE] for a listed folder, creates it and saves again, once', async () => {
    const { service, append, mailboxCreate } = buildService(
      [{ path: 'Drafts', specialUse: '\\Drafts' }],
      [tryCreate()],
    );
    const result = await service.saveDraft('acct', draft);
    expect(mailboxCreate).toHaveBeenCalledTimes(1);
    expect(append).toHaveBeenCalledTimes(2);
    expect(result).toEqual({ id: 7, mailbox: 'Drafts', created: true });
  });

  it('does not loop when the save still fails after creating the folder', async () => {
    const { service, append, mailboxCreate } = buildService(
      [{ path: 'INBOX' }],
      [tryCreate(), tryCreate()],
    );
    await expect(service.saveDraft('acct', draft)).rejects.toThrow(/TRYCREATE/);
    expect(mailboxCreate).toHaveBeenCalledTimes(1);
    expect(append).toHaveBeenCalledTimes(1);
  });

  it('passes on any other refusal without creating a folder', async () => {
    const quota = Object.assign(new Error('Command failed'), {
      response: '7 NO [OVERQUOTA] Quota exceeded',
    });
    const { service, mailboxCreate } = buildService(
      [{ path: 'Drafts', specialUse: '\\Drafts' }],
      [quota],
    );
    await expect(service.saveDraft('acct', draft)).rejects.toThrow(/OVERQUOTA/);
    expect(mailboxCreate).not.toHaveBeenCalled();
  });

  it('explains when the folder cannot be created', async () => {
    const { service, mailboxCreate, append } = buildService([{ path: 'INBOX' }]);
    mailboxCreate.mockRejectedValueOnce(
      Object.assign(new Error('Command failed'), { response: '3 NO Permission denied' }),
    );
    await expect(service.saveDraft('acct', draft)).rejects.toThrow(
      /no Drafts folder, and making one failed: .*Permission denied/,
    );
    expect(append).not.toHaveBeenCalled();
  });
});
