/**
 * A draft saved with attachments must carry them in the message APPENDed to
 * Drafts, or send_draft later sends without them.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import ImapService from './imap.service.js';

function buildService(account: Record<string, unknown> = {}) {
  const append = vi.fn().mockResolvedValue({ uid: 42 });
  const client = {
    usable: true,
    list: vi.fn().mockResolvedValue([{ path: 'Drafts', specialUse: '\\Drafts' }]),
    append,
  };
  const service = new ImapService({
    getImapClient: async () => client,
    getAccount: () => ({
      email: 'me@example.test',
      fullName: 'Me',
      smtp: { host: 'smtp.example.test' },
      ...account,
    }),
  } as never);
  return { service, append };
}

/** Split a raw MIME message into its parts' header blocks and decoded bodies. */
function attachmentsOf(raw: string): { filename: string; bytes: Buffer }[] {
  const boundary = /boundary="?([^";\r\n]+)"?/i.exec(raw)?.[1];
  if (!boundary) return [];
  return raw
    .split(`--${boundary}`)
    .slice(1, -1)
    .flatMap((part) => {
      const [head = '', ...rest] = part.replace(/^\r\n/, '').split('\r\n\r\n');
      const unfolded = head.replace(/\r\n[ \t]+/g, ' ');
      if (!/Content-Disposition:\s*attachment/i.test(unfolded)) return [];
      const filename = /filename="?([^";\r\n]+)"?/i.exec(unfolded)?.[1] ?? '';
      const body = rest.join('\r\n\r\n').replace(/\s+/g, '');
      return [{ filename, bytes: Buffer.from(body, 'base64') }];
    });
}

describe('saveDraft attachments', () => {
  it('includes a base64 attachment in the appended draft', async () => {
    const { service, append } = buildService();
    const bytes = Buffer.from('%PDF-1.4 fake pdf bytes\n');

    await service.saveDraft('acct', {
      to: ['bob@example.test'],
      subject: 's',
      body: 'see attached',
      attachments: [
        {
          filename: 'report.pdf',
          contentType: 'application/pdf',
          content: bytes.toString('base64'),
        },
      ],
    });

    const raw = (append.mock.calls[0][1] as Buffer).toString('latin1');
    expect(raw).toMatch(/Content-Type: multipart\/mixed/i);
    const found = attachmentsOf(raw);
    expect(found).toHaveLength(1);
    expect(found[0]?.filename).toBe('report.pdf');
    expect(found[0]?.bytes.equals(bytes)).toBe(true);
  });

  it('includes a local-file attachment in the appended draft', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'draft-att-test-'));
    const file = path.join(dir, 'notes.txt');
    const bytes = Buffer.from('line one\nline two\n');
    fs.writeFileSync(file, bytes);
    try {
      const { service, append } = buildService();

      await service.saveDraft('acct', {
        to: ['bob@example.test'],
        subject: 's',
        body: 'see attached',
        attachments: [{ path: file }],
      });

      const raw = (append.mock.calls[0][1] as Buffer).toString('latin1');
      const found = attachmentsOf(raw);
      expect(found).toHaveLength(1);
      expect(found[0]?.filename).toBe('notes.txt');
      expect(found[0]?.bytes.equals(bytes)).toBe(true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('send_draft attachments', () => {
  it('sends the draft with the attachments stored on it, fetched from the Drafts folder', async () => {
    const { default: SmtpService } = await import('./smtp.service.js');
    const sendMail = vi.fn().mockResolvedValue({ messageId: '<sent@example.invalid>' });
    const parts = [
      {
        filename: 'report.pdf',
        content: 'JVBERi0xLjQ=',
        contentType: 'application/pdf',
        encoding: 'base64' as const,
      },
    ];
    const fetchMessageAttachments = vi.fn().mockResolvedValue(parts);
    const imapService = {
      fetchDraft: vi.fn().mockResolvedValue({
        email: {
          subject: 'Report',
          to: [{ address: 'bob@example.invalid' }],
          bodyText: 'see attached',
          attachments: [{ filename: 'report.pdf', mimeType: 'application/pdf', size: 9 }],
        },
        mailbox: 'Drafts',
      }),
      fetchMessageAttachments,
      trashDraft: vi.fn().mockResolvedValue([]),
      appendSent: vi.fn().mockResolvedValue({ appended: true, folder: 'Sent' }),
    };
    const svc = new SmtpService(
      {
        getAccount: () => ({
          email: 'me@example.invalid',
          fullName: 'Me',
          smtp: { host: 'smtp.example.invalid' },
        }),
        getSmtpTransport: async () => ({ sendMail }),
      } as never,
      { tryConsume: () => true } as never,
      imapService as never,
    );

    await svc.sendDraft('work', 77, undefined, true);

    expect(fetchMessageAttachments).toHaveBeenCalledWith(
      'work',
      '77',
      'Drafts',
      expect.any(Number),
    );
    const payload = sendMail.mock.calls.at(-1)?.[0] as { attachments?: typeof parts };
    expect(payload.attachments).toEqual(parts);
  });
});
