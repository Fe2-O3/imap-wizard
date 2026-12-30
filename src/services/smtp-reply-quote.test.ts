/**
 * A reply used to carry only the new text, so the recipient saw an answer with
 * no sign of what it answered. Every desktop client quotes the original; so
 * does this. An HTML original is quoted as escaped text, never as raw markup,
 * because its markup is controlled by the sender.
 *
 * Ported from codefuturist/email-mcp d2bdf40 and 44a0364.
 */

import { MAX_EMAIL_BODY_LENGTH } from '../safety/validation.js';
import SmtpService from './smtp.service.js';

const sendMail = vi.fn().mockResolvedValue({ messageId: '<sent@example.invalid>' });

const original = {
  id: '42',
  subject: 'Project update',
  date: 'Mon, 25 May 2026 16:11:00 +0200',
  from: { name: 'Alex', address: 'alex@example.invalid' },
  to: [{ address: 'me@example.invalid' }],
  cc: [],
  messageId: '<orig-42@example.invalid>',
  references: ['<root@example.invalid>'],
  bodyText: 'Where are we on the launch?' as string | undefined,
  bodyHtml: undefined as string | undefined,
  bodyIncomplete: undefined as boolean | undefined,
  attachments: [],
};

function buildService(overrides: Partial<typeof original> = {}) {
  sendMail.mockClear();
  const connections = {
    getAccount: () => ({
      email: 'me@example.invalid',
      fullName: 'Me',
      smtp: { host: 'smtp.example.invalid' },
    }),
    getSmtpTransport: async () => ({ sendMail }),
  };
  const imapService = { getEmail: async () => ({ ...original, ...overrides }) };
  return new SmtpService(
    connections as never,
    { tryConsume: () => true } as never,
    imapService as never,
  );
}

function sent(): Record<string, string> {
  return sendMail.mock.calls.at(-1)?.[0] as Record<string, string>;
}

describe('reply quotes the original', () => {
  it('appends an attribution and > lines below a text reply by default', async () => {
    await buildService().replyToEmail('a', { emailId: '42', body: 'On it.' });
    expect(sent().text).toContain('On it.');
    expect(sent().text).toContain(
      'On Mon, 25 May 2026 16:11:00 +0200, Alex <alex@example.invalid> wrote:',
    );
    expect(sent().text).toContain('> Where are we on the launch?');
    expect(sent().inReplyTo).toBe('<orig-42@example.invalid>');
  });

  it.each([false, true])('marks a partly read original and warns (html: %s)', async (html) => {
    const svc = buildService({ bodyIncomplete: true });
    const result = await svc.replyToEmail('a', { emailId: '42', body: 'On it.', html });
    expect(sent()[html ? 'html' : 'text']).toMatch(
      /Where are we on the launch\?\n(> )?\[the rest of the original could not be read\]/,
    );
    expect(result.warnings?.join()).toMatch(/quote is incomplete/);
  });

  it('says nothing about a partly read original it does not quote', async () => {
    const svc = buildService({ bodyIncomplete: true });
    const result = await svc.replyToEmail('a', { emailId: '42', body: 'Hi', quoteOriginal: false });
    expect(sent().text).toBe('Hi');
    expect(result.warnings).toBeUndefined();
  });

  it('sends the bare body when quoteOriginal is false', async () => {
    await buildService().replyToEmail('a', { emailId: '42', body: 'On it.', quoteOriginal: false });
    expect(sent().text).toBe('On it.');
  });

  it('quotes an HTML original as escaped text, never as raw markup', async () => {
    const svc = buildService({
      bodyText: undefined,
      bodyHtml: '<p>Hi</p></blockquote><img src=x onerror=alert(1)><p>Forged</p>',
    });
    await svc.replyToEmail('a', { emailId: '42', body: '<p>Reply</p>', html: true });
    expect(sent().html).toContain('<blockquote type="cite"');
    expect(sent().html).not.toContain('<img');
    expect(sent().html?.match(/<\/blockquote>/g)).toHaveLength(1);
    expect(sent().text).toContain('Reply');
  });

  it('adds a text alternative to an HTML reply', async () => {
    await buildService().replyToEmail('a', { emailId: '42', body: '<b>Yes</b>', html: true });
    expect(sent().text).toContain('Yes');
    expect(sent().html).toContain('<b>Yes</b>');
  });
});

describe('send_email with html', () => {
  it('carries a text alternative', async () => {
    await buildService().sendEmail('a', {
      to: ['x@example.invalid'],
      subject: 's',
      body: '<p>Hello</p>',
      html: true,
    });
    expect(sent().html).toBe('<p>Hello</p>');
    expect(sent().text).toBe('Hello');
  });
});

describe('inline images', () => {
  it('sends a cid attachment as an inline part, in send_email and in a reply', async () => {
    const img = { filename: 'logo.png', content: 'aGk=', contentType: 'image/png', cid: 'logo@x' };
    await buildService().sendEmail('a', {
      to: ['x@example.invalid'],
      subject: 's',
      body: '<img src="cid:logo@x">',
      html: true,
      attachments: [img],
    });
    expect(sent().attachments).toEqual([
      expect.objectContaining({
        cid: 'logo@x',
        contentDisposition: 'inline',
        filename: 'logo.png',
      }),
    ]);
    await buildService().replyToEmail('a', {
      emailId: '42',
      body: '<img src="cid:logo@x">',
      html: true,
      attachments: [img],
    });
    expect(sent().attachments).toEqual([
      expect.objectContaining({ cid: 'logo@x', contentDisposition: 'inline' }),
    ]);
  });

  it('leaves an ordinary attachment as an attachment', async () => {
    await buildService().sendEmail('a', {
      to: ['x@example.invalid'],
      subject: 's',
      body: 'b',
      attachments: [{ filename: 'a.txt', content: 'aGk=' }],
    });
    const [att] = sent().attachments as unknown as Array<Record<string, unknown>>;
    expect(att?.cid).toBeUndefined();
    expect(att?.contentDisposition).toBeUndefined();
  });
});

describe('reply quote size', () => {
  it('keeps body plus quote within the body limit, ending the quote with a marker', async () => {
    const reply = 'r'.repeat(1000);
    const svc = buildService({ bodyText: 'x'.repeat(MAX_EMAIL_BODY_LENGTH) });
    await svc.replyToEmail('a', { emailId: '42', body: reply });
    expect(sent().text.length).toBeLessThanOrEqual(MAX_EMAIL_BODY_LENGTH);
    expect(sent().text.startsWith(reply)).toBe(true);
    expect(sent().text).toContain('[quote truncated]');
  });

  it('applies the same limit to an HTML reply', async () => {
    const svc = buildService({ bodyText: '<&>'.repeat(MAX_EMAIL_BODY_LENGTH / 3) });
    await svc.replyToEmail('a', { emailId: '42', body: '<p>Hi</p>', html: true });
    expect(sent().html.length).toBeLessThanOrEqual(MAX_EMAIL_BODY_LENGTH);
    expect(sent().html).toContain('[quote truncated]');
  });
});
