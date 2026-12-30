/**
 * A server can take a mail for some recipients and refuse others. nodemailer
 * reports that as a success with a `rejected` list, which nobody read: the
 * send said "sent" and the refused people never got it.
 *
 * Adapted from Mailoo (https://github.com/Bitfloo/mailoo, commit 1a85408),
 * Copyright (c) 2026 Bitfloo, LGPL-3.0-or-later.
 */

import { refusedForAudit, warningLines } from '../tools/schema-helpers.js';
import SmtpService from './smtp.service.js';

const sendMail = vi.fn();
const trashDraft = vi.fn();

const message = {
  subject: 'S',
  date: 'Mon, 25 May 2026 16:11:00 +0200',
  from: { address: 'alex@example.invalid' },
  to: [{ address: 'bob@example.invalid' }],
  messageId: '<o@example.invalid>',
  bodyText: 'hello',
  attachments: [],
};

function service() {
  return new SmtpService(
    {
      getAccount: () => ({
        email: 'me@example.invalid',
        fullName: 'Me',
        smtp: { host: 'smtp.example.invalid' },
      }),
      getSmtpTransport: async () => ({ sendMail }),
    } as never,
    { tryConsume: () => true } as never,
    {
      getEmail: async () => message,
      fetchDraft: async () => ({ email: message, mailbox: 'Drafts' }),
      fetchMessageAttachments: async () => [],
      trashDraft,
    } as never,
  );
}

beforeEach(() => {
  sendMail.mockReset().mockResolvedValue({
    messageId: '<m@example.invalid>',
    accepted: ['bob@example.invalid'],
    rejected: ['gone@example.invalid'],
  });
  trashDraft.mockReset().mockResolvedValue(['Trash note']);
});

describe('a send the server refused for some recipients', () => {
  const sends: [string, (s: SmtpService) => Promise<unknown>][] = [
    [
      'sendEmail',
      (s) =>
        s.sendEmail('a', {
          to: ['bob@example.invalid', 'gone@example.invalid'],
          subject: 'S',
          body: 'b',
        }),
    ],
    ['replyToEmail', (s) => s.replyToEmail('a', { emailId: '1', body: 'b' })],
    ['forwardEmail', (s) => s.forwardEmail('a', { emailId: '1', to: ['gone@example.invalid'] })],
    ['sendDraft', (s) => s.sendDraft('a', 1)],
  ];

  it.each(sends)('%s reports who was refused and does not throw', async (_name, send) => {
    const result = (await send(service())) as {
      status: string;
      rejected?: string[];
      warnings?: string[];
    };
    expect(result.status).toBe('sent');
    expect(result.rejected).toEqual(['gone@example.invalid']);
    expect(result.warnings?.[0]).toContain('refused: gone@example.invalid');
    expect(result.warnings?.[0]).toContain('only to the refused ones');
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  it('keeps the draft warnings next to the refusal', async () => {
    const result = await service().sendDraft('a', 1);
    expect(result.warnings).toHaveLength(2);
    expect(result.warnings?.[1]).toBe('Trash note');
  });

  it('adds nothing when every recipient was accepted', async () => {
    sendMail.mockResolvedValue({ messageId: '<m@example.invalid>', rejected: [] });
    const result = await service().sendEmail('a', {
      to: ['bob@example.invalid'],
      subject: 'S',
      body: 'b',
    });
    expect(result).toEqual({ messageId: '<m@example.invalid>', status: 'sent' });
    expect(warningLines(result)).toBe('');
    expect(refusedForAudit(result)).toEqual({});
  });
});
