import type { IConnectionManager } from '../connections/types.js';
import type RateLimiter from '../safety/rate-limiter.js';
import type { Email } from '../types/index.js';
import type ImapService from './imap.service.js';
import SmtpService from './smtp.service.js';

// ---------------------------------------------------------------------------
// Mock helpers
// ---------------------------------------------------------------------------

function createMockTransport() {
  return {
    sendMail: vi.fn().mockResolvedValue({ messageId: '<test@example.com>' }),
  };
}

function createMockConnectionManager(mockTransport: ReturnType<typeof createMockTransport>) {
  return {
    getAccount: vi.fn().mockReturnValue({
      name: 'test',
      email: 'test@example.com',
      fullName: 'Test User',
      username: 'test@example.com',
      imap: { host: 'imap.example.com', port: 993, tls: true, starttls: false, verifySsl: true },
      smtp: { host: 'smtp.example.com', port: 465, tls: true, starttls: false, verifySsl: true },
    }),
    getAccountNames: vi.fn().mockReturnValue(['test']),
    getImapClient: vi.fn(),
    getSmtpTransport: vi.fn().mockResolvedValue(mockTransport),
    closeAll: vi.fn(),
    invalidateSmtpTransport: vi.fn(),
  } satisfies IConnectionManager;
}

function createMockRateLimiter(allowed = true) {
  return {
    tryConsume: vi.fn().mockReturnValue(allowed),
    remaining: vi.fn().mockReturnValue(allowed ? 9 : 0),
  } as unknown as RateLimiter;
}

function createMockImapService() {
  return {} as unknown as ImapService;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('SmtpService', () => {
  let transport: ReturnType<typeof createMockTransport>;
  let connections: ReturnType<typeof createMockConnectionManager>;
  let rateLimiter: RateLimiter;
  let service: SmtpService;

  beforeEach(() => {
    transport = createMockTransport();
    connections = createMockConnectionManager(transport);
    rateLimiter = createMockRateLimiter(true);
    service = new SmtpService(connections, rateLimiter, createMockImapService());
  });

  describe('sendEmail', () => {
    it('sends email via SMTP transport', async () => {
      const result = await service.sendEmail('test', {
        to: ['recipient@example.com'],
        subject: 'Hello',
        body: 'World',
      });

      expect(result).toEqual({
        messageId: '<test@example.com>',
        status: 'sent',
      });
      expect(transport.sendMail).toHaveBeenCalledWith(
        expect.objectContaining({
          from: { name: 'Test User', address: 'test@example.com' },
          to: 'recipient@example.com',
          subject: 'Hello',
          text: 'World',
        }),
      );
    });

    it('throws when rate limited', async () => {
      rateLimiter = createMockRateLimiter(false);
      service = new SmtpService(connections, rateLimiter, createMockImapService());

      await expect(
        service.sendEmail('test', {
          to: ['recipient@example.com'],
          subject: 'Hello',
          body: 'World',
        }),
      ).rejects.toThrow('Rate limit exceeded');

      expect(transport.sendMail).not.toHaveBeenCalled();
    });

    it('includes CC and BCC when provided', async () => {
      await service.sendEmail('test', {
        to: ['a@example.com'],
        subject: 'Test',
        body: 'Body',
        cc: ['cc1@example.com', 'cc2@example.com'],
        bcc: ['bcc@example.com'],
      });

      expect(transport.sendMail).toHaveBeenCalledWith(
        expect.objectContaining({
          cc: 'cc1@example.com, cc2@example.com',
          bcc: 'bcc@example.com',
        }),
      );
    });

    it('sends as HTML when html=true', async () => {
      await service.sendEmail('test', {
        to: ['a@example.com'],
        subject: 'HTML Test',
        body: '<h1>Hello</h1>',
        html: true,
      });

      const call = transport.sendMail.mock.calls[0][0];
      expect(call.html).toBe('<h1>Hello</h1>');
      // An HTML send also carries a text alternative (ported from upstream 88c32bc).
      expect(call.text).toBe('Hello');
    });
  });

  describe('replyToEmail reply-all recipients', () => {
    function email(from: string, to: string[], cc: string[], messageId: string): Email {
      return {
        id: '1',
        from: { address: from },
        to: to.map((address) => ({ address })),
        cc: cc.map((address) => ({ address })),
        subject: 'Hello',
        messageId,
        references: [],
        attachments: [],
        headers: {},
        date: '2026-10-01T08:00:00.000Z',
        seen: true,
        flagged: false,
        answered: false,
        hasAttachments: false,
        labels: [],
      };
    }

    async function replyAll(email: Email) {
      const imap = { getEmail: vi.fn().mockResolvedValue(email) } as unknown as ImapService;
      service = new SmtpService(connections, rateLimiter, imap);
      await service.replyToEmail('test', {
        emailId: '1',
        body: 'Thanks',
        replyAll: true,
        quoteOriginal: false,
      });
      return transport.sendMail.mock.calls.at(-1)?.[0];
    }

    it('omits our address in any case from To and Cc', async () => {
      const mail = await replyAll(
        email(
          'sender@example.net',
          ['TEST@example.com', 'friend@example.net'],
          ['test@EXAMPLE.com', 'other@example.net'],
          '<one@example.net>',
        ),
      );

      expect(mail?.to).toBe('sender@example.net, friend@example.net');
      expect(mail?.cc).toBe('other@example.net');
    });

    it('sends a person once when they appear as the reply target, in To, and in Cc', async () => {
      const mail = await replyAll(
        email(
          'Friend@Example.net',
          ['friend@example.NET', 'another@example.net'],
          ['ANOTHER@example.net', 'last@example.net'],
          '<two@example.net>',
        ),
      );

      expect(mail?.to).toBe('Friend@Example.net, another@example.net');
      expect(mail?.cc).toBe('last@example.net');
    });

    it('keeps the reply target when it is the only recipient and is our own address', async () => {
      const mail = await replyAll(
        email(
          'TEST@Example.com',
          ['test@example.com'],
          ['Test@Example.COM'],
          '<three@example.net>',
        ),
      );

      expect(mail?.to).toBe('TEST@Example.com');
      expect(mail?.cc).toBeUndefined();
    });
  });
});
