/**
 * send_draft moves the draft to Trash once it is sent, so whatever it leaves
 * out is lost. It used to send a blank mail when the text could not be read,
 * and to drop inline images such as a signature logo.
 *
 * Adapted from Mailoo (https://github.com/Bitfloo/mailoo, commits ddd1905 and
 * 84ecd4b), Copyright (c) 2026 Bitfloo, LGPL-3.0-or-later.
 */

import MailComposer from 'nodemailer/lib/mail-composer/index.js';
import ImapService from './imap.service.js';
import SmtpService from './smtp.service.js';

const text = { part: '1', type: 'text/plain', size: 5 };
const html = { part: '1.1', type: 'text/html', size: 60 };
const logo = {
  part: '1.2',
  type: 'image/png',
  size: 4,
  id: '<logo@x>',
  disposition: 'inline',
  dispositionParameters: { filename: 'logo.png' },
};
const report = {
  part: '2',
  type: 'application/pdf',
  size: 6,
  id: '<pdf@x>',
  disposition: 'attachment',
  dispositionParameters: { filename: 'report.pdf' },
};
const withLogo = {
  type: 'multipart/mixed',
  childNodes: [{ part: '1', type: 'multipart/related', childNodes: [html, logo] }, report],
};
const logoHtml = '<p>Hi</p><img src="cid:logo@x">';

/** `parts` maps a part number to its bytes; a missing one is answered with no content. */
function setup(bodyStructure: unknown, parts: Record<string, string>) {
  const client = {
    usable: true,
    capabilities: new Set(['UIDPLUS', 'MOVE']),
    list: vi.fn().mockResolvedValue([
      { path: 'Drafts', specialUse: '\\Drafts', flags: new Set() },
      { path: 'Trash', specialUse: '\\Trash', flags: new Set() },
    ]),
    getMailboxLock: vi.fn().mockResolvedValue({ release: vi.fn() }),
    fetchOne: vi.fn().mockResolvedValue({
      uid: 7,
      envelope: { subject: 'S', to: [{ address: 'bob@example.invalid' }] },
      flags: new Set(['\\Draft']),
      bodyStructure,
      headers: Buffer.from('Subject: S\r\n\r\n'),
    }),
    download: vi.fn(async (_uid: string, part: string) =>
      parts[part] === undefined
        ? {}
        : {
            content: (async function* () {
              yield Buffer.from(parts[part]);
            })(),
          },
    ),
  };
  const sendMail = vi.fn().mockResolvedValue({ messageId: '<m@x>' });
  const connections = {
    getImapClient: async () => client,
    getAccount: () => ({
      email: 'me@example.invalid',
      appendSent: false,
      smtp: { host: 'smtp.example.invalid' },
    }),
    getSmtpTransport: async () => ({ sendMail }),
  };
  const imap = new ImapService(connections as never);
  const trashDraft = vi.spyOn(imap, 'trashDraft').mockResolvedValue([]);
  const limiter = { tryConsume: () => true, remaining: () => 5 };
  const smtp = new SmtpService(connections as never, limiter as never, imap);
  return { smtp, sendMail, trashDraft };
}

type Sent = {
  text?: string;
  attachments?: { filename?: string; cid?: string; contentDisposition?: string; content: string }[];
};
const payload = (sendMail: ReturnType<typeof vi.fn>) => sendMail.mock.calls[0]?.[0] as Sent;

describe('send_draft with text that cannot be read', () => {
  it('sends nothing and leaves the draft where it is', async () => {
    const { smtp, sendMail, trashDraft } = setup(text, {});
    await expect(smtp.sendDraft('a', 7)).rejects.toThrow(/could not be read in full/);
    expect(sendMail).not.toHaveBeenCalled();
    expect(trashDraft).not.toHaveBeenCalled();
  });

  it('says so in a dry run too', async () => {
    const { smtp } = setup(text, {});
    await expect(smtp.previewSendDraft('a', 7)).rejects.toThrow(/could not be read in full/);
  });

  it('sends a draft whose text really is empty, however the server says so', async () => {
    const { smtp, sendMail } = setup({ ...text, size: 0 }, {});
    await smtp.sendDraft('a', 7);
    expect(payload(sendMail).text).toBe('');
  });

  it('forward_email refuses as well, instead of forwarding an empty quote', async () => {
    const { smtp, sendMail } = setup(text, {});
    await expect(
      smtp.forwardEmail('a', { emailId: '7', to: ['bob@example.invalid'] }),
    ).rejects.toThrow(/was not forwarded/);
    expect(sendMail).not.toHaveBeenCalled();
  });
});

describe('send_draft keeps every part', () => {
  it('sends the inline image tied to the HTML that shows it', async () => {
    const { smtp, sendMail } = setup(withLogo, { '1.1': logoHtml, '1.2': 'PNG!', '2': '%PDF-1' });
    await smtp.sendDraft('a', 7);

    const { attachments } = payload(sendMail);
    expect(attachments).toHaveLength(2);
    expect(attachments?.[0]).toMatchObject({
      filename: 'logo.png',
      cid: 'logo@x',
      contentDisposition: 'inline',
      content: Buffer.from('PNG!').toString('base64'),
    });
    // The PDF has a Content-ID that nothing refers to: it stays an ordinary attachment.
    expect(attachments?.[1]).toMatchObject({
      filename: 'report.pdf',
      contentDisposition: 'attachment',
    });
    expect(attachments?.[1]?.cid).toBeUndefined();

    const raw = (await new MailComposer(payload(sendMail) as never).compile().build()).toString();
    expect(raw).toMatch(/multipart\/related/);
    expect(raw).toMatch(/content-id: <logo@x>/i);
  });

  it('stops when a part cannot be read, and keeps the draft', async () => {
    const { smtp, sendMail, trashDraft } = setup(withLogo, { '1.1': logoHtml, '2': '%PDF-1' });
    await expect(smtp.sendDraft('a', 7)).rejects.toThrow(/logo\.png/);
    expect(sendMail).not.toHaveBeenCalled();
    expect(trashDraft).not.toHaveBeenCalled();
  });

  it('stops when the text comes back empty but should not be', async () => {
    const { smtp, sendMail } = setup({ ...text, size: 500 }, { TEXT: '', '1': '' });
    await expect(smtp.sendDraft('a', 7)).rejects.toThrow(/could not be read in full/);
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('stops when a part comes back empty but should not be', async () => {
    const parts = { '1.1': logoHtml, '1.2': '', '2': '%PDF-1' };
    const { smtp, sendMail } = setup(withLogo, parts);
    await expect(smtp.sendDraft('a', 7)).rejects.toThrow(/no content for "logo\.png"/);
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('counts an attached message as one file and sends an unnamed part', async () => {
    const structure = {
      type: 'multipart/mixed',
      childNodes: [
        text,
        { part: '2', type: 'message/rfc822', size: 9, childNodes: [{ ...text, part: '2' }] },
        { part: '3', type: 'image/gif', size: 3 },
      ],
    };
    const { smtp, sendMail } = setup(structure, { '1': 'hello', '2': 'From: x\r\n', '3': 'GIF' });
    await smtp.sendDraft('a', 7);
    expect(payload(sendMail).text).toBe('hello');
    expect(payload(sendMail).attachments).toHaveLength(2);
  });

  it('forward_email still leaves the inline image out', async () => {
    const { smtp, sendMail } = setup(withLogo, { '1.1': logoHtml, '1.2': 'PNG!', '2': '%PDF-1' });
    await smtp.forwardEmail('a', { emailId: '7', to: ['bob@example.invalid'] });
    expect(payload(sendMail).attachments?.map((a) => a.filename)).toEqual(['report.pdf']);
  });
});
