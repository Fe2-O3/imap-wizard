/**
 * The approval step, driven over the real protocol in both of its forms: 2025-era clients get
 * the form as a server request during the call, 2026-07-28 clients get an `input_required`
 * result and call again with the answer.
 *
 * The rule under test: nothing is sent, deleted or forwarded unless the owner said yes to
 * exactly that, and every other outcome leaves the mailbox as it was (or with a draft).
 */

import { createServer as createHttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import { NodeStreamableHTTPServerTransport } from '@modelcontextprotocol/node';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';

import { SettingsSchema } from '../config/schema.js';
import createServer from '../server.js';
import SmtpService from '../services/smtp.service.js';
import registerAllTools from '../tools/register.js';
import type { AppConfig } from '../types/index.js';

vi.mock('../config/loader.js', () => ({
  readAllowedRedirects: async () => ['me@ok.test'],
  readAllowedPrograms: async () => [],
}));
vi.mock('./audit.js', () => ({ default: { log: vi.fn(async () => undefined) } }));

const account = {
  name: 'work',
  email: 'me@example.test',
  smtp: { host: 'smtp.example.test' },
  imap: { host: 'imap.example.test' },
};

interface Form {
  message: string;
  requestedSchema: { properties: Record<string, { enum?: string[] }>; required?: string[] };
}
interface Result {
  isError?: boolean;
  content: { text: string }[];
}
type Answer = { action: 'accept' | 'decline' | 'cancel'; content?: Record<string, string> };

const YES: Answer = { action: 'accept', content: { answer: 'Yes' } };

const textOf = (result: Result) => result.content.map((c) => c.text).join('\n');

function world(requireApproval = true) {
  const sendMail = vi.fn(async (_mail: Record<string, unknown>) => ({ messageId: '<sent@x>' }));
  const tryConsume = vi.fn(() => true);
  const original = {
    subject: 'Hello',
    date: '2026-08-01T10:00:00Z',
    messageId: '<orig@example.test>',
    from: { address: 'alice@example.test' },
    to: [{ address: 'me@example.test' }],
    bodyText: 'the original text',
  };
  const imap = {
    getEmail: vi.fn(async () => ({ ...original })),
    fetchMessageAttachments: vi.fn(async () => []),
    fetchDraft: vi.fn(async () => ({
      email: { ...original, to: [{ address: 'bob@example.test' }], subject: 'Draft subject' },
      mailbox: 'Drafts',
    })),
    appendSent: vi.fn(async () => ({ appended: true })),
    trashDraft: vi.fn(async () => []),
    saveComposedDraft: vi.fn(async (_account: string, _mail: Record<string, unknown>) => ({
      id: 77,
      mailbox: 'Drafts',
    })),
    previewDelete: vi.fn(async () => ({ summary: 'Would delete', notes: [] })),
    getEmailFlags: vi.fn(async () => ({ from: 'alice@example.test', subject: 'Hello', date: 'd' })),
    deleteEmail: vi.fn(async () => []),
    listMailboxes: vi.fn(async () => []),
  };
  const connections = {
    getAccount: () => account,
    getAccountNames: () => ['work'],
    getSmtpTransport: async () => ({ sendMail }),
  };
  const smtp = new SmtpService(
    connections as never,
    { tryConsume, remaining: () => 5 } as never,
    imap as never,
  );
  const scheduler = {
    schedule: vi.fn(
      async (_a: string, o: { subject: string }, approve?: (m: object) => unknown) => {
        await approve?.({ to: 'bob@example.test', subject: o.subject, text: 'later' });
        return { id: 'job', sendAt: 'x' };
      },
    ),
  };
  const rules = {
    load: vi.fn(async () => []),
    add: vi.fn(async (rule: object) => ({ ...rule, id: 'r1' })),
  };
  const session = {
    listScripts: vi.fn(async () => [{ name: 'fwd', active: false }]),
    getScript: vi.fn(async () => 'redirect "me@ok.test";'),
    checkScript: vi.fn(async () => ({ supported: true, ok: true, message: '' })),
    putScript: vi.fn(async () => ({})),
    setActive: vi.fn(async () => undefined),
    scrub: (t: string) => t,
  };
  const settings = SettingsSchema.parse({});
  const config = {
    settings: {
      readOnly: false,
      requireApproval,
      toolset: 'full',
      verification: { enabled: false, includeMagicLinks: false },
      watcher: { enabled: false, folders: ['INBOX'], idleTimeout: settings.watcher.idle_timeout },
    },
    sieve: { allowedRedirects: ['me@ok.test'], allowedPrograms: [] },
    accounts: [account],
  } as unknown as AppConfig;

  const build = () => {
    const server = createServer();
    const none = {} as never;
    registerAllTools(
      server,
      connections as never,
      imap as never,
      smtp,
      config,
      { applyTemplate: async () => ({ subject: 'T', body: 'templated' }) } as never,
      none,
      none,
      none,
      scheduler as never,
      none,
      { getHooksConfig: () => ({}) } as never,
      {
        localRulesStore: rules as never,
        sieveService: {
          withSession: async (_a: unknown, run: (s: unknown) => unknown) => run(session),
        } as never,
      },
    );
    return server;
  };
  return { build, sendMail, tryConsume, imap, scheduler, rules, session };
}

/** A 2025-era client. Without `answer` it does not declare elicitation. */
async function legacy(w: ReturnType<typeof world>, answer?: Answer | (() => Answer)) {
  const forms: Form[] = [];
  const client = new Client(
    { name: 't', version: '1' },
    { capabilities: answer ? { elicitation: {} } : {} },
  );
  if (answer) {
    client.setRequestHandler(ElicitRequestSchema, async (request) => {
      forms.push(request.params as unknown as Form);
      return typeof answer === 'function' ? answer() : answer;
    });
  }
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([w.build().connect(b), client.connect(a as never)]);
  const call = async (name: string, args: Record<string, unknown>) =>
    (await client.callTool({ name, arguments: { account: 'work', ...args } })) as unknown as Result;
  return { call, forms };
}

const mail = { to: ['bob@example.test'], subject: 'Hi', body: 'the text' };

describe('approval step, 2025-era client', () => {
  it('is off by default and asks nothing', async () => {
    expect(SettingsSchema.parse({}).require_approval).toBe(false);
    const w = world(false);
    const { call, forms } = await legacy(w, YES);
    expect((await call('send_email', mail)).isError).toBeUndefined();
    expect(forms).toHaveLength(0);
    expect(w.sendMail).toHaveBeenCalledTimes(1);
  });

  it('shows who, what and which files, then sends on yes', async () => {
    const w = world();
    const { call, forms } = await legacy(w, YES);
    const result = await call('send_email', {
      ...mail,
      cc: ['carol@example.test'],
      bcc: ['hidden@example.test'],
      attachments: [{ filename: 'a.txt', base64: Buffer.from('hello').toString('base64') }],
    });
    expect(result.isError).toBeUndefined();
    expect(forms).toHaveLength(1);
    for (const part of [
      'bob@example.test',
      'carol@example.test',
      'hidden@example.test',
      'a.txt (5 bytes)',
      'Subject: Hi',
      'the text',
    ]) {
      expect(forms[0]?.message).toContain(part);
    }
    // Claude Code shows only the first three lines, so everything starts there.
    expect(forms[0]?.message.split('\n')).toHaveLength(3);
    // The safe answer comes first and nothing is filled in.
    expect(forms[0]?.requestedSchema.properties.answer).toEqual({
      type: 'string',
      title: 'Go ahead?',
      description: '3 recipients, 1 file, 8 characters. If you cannot see them all, pick No.',
      enum: ['No', 'Yes'],
    });
    expect(w.sendMail).toHaveBeenCalledTimes(1);
    // One send uses up one send, not one per round.
    expect(w.tryConsume).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a "No"', { action: 'accept', content: { answer: 'No' } }],
    ['a decline', { action: 'decline' }],
  ] as [string, Answer][])('sends nothing and keeps nothing on %s', async (_name, answer) => {
    const w = world();
    const { call } = await legacy(w, answer);
    const result = await call('send_email', mail);
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('declined');
    expect(w.sendMail).not.toHaveBeenCalled();
    expect(w.imap.saveComposedDraft).not.toHaveBeenCalled();
    expect(w.tryConsume).not.toHaveBeenCalled();
  });

  it('never sends on an accept without an answer', async () => {
    const w = world();
    const { call } = await legacy(w, { action: 'accept', content: {} });
    expect((await call('send_email', mail)).isError).toBe(true);
    expect(w.sendMail).not.toHaveBeenCalled();
  });

  it.each([
    ['the app has no forms', undefined, 'cannot show'],
    ['nobody answers', { action: 'cancel' } as Answer, 'without an answer'],
  ])('saves a draft when %s', async (_name, answer, words) => {
    const w = world();
    const { call } = await legacy(w, answer);
    const result = await call('send_email', { ...mail, bcc: ['hidden@example.test'] });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain(words);
    expect(textOf(result)).toContain('ID: 77');
    expect(w.sendMail).not.toHaveBeenCalled();
    expect(w.imap.saveComposedDraft).toHaveBeenCalledTimes(1);
    expect(w.imap.saveComposedDraft.mock.calls[0]?.[1]).toMatchObject({
      to: 'bob@example.test',
      bcc: 'hidden@example.test',
      text: 'the text',
    });
  });

  it('asks again when the message changed while the form was open', async () => {
    const w = world();
    let round = 0;
    const { call, forms } = await legacy(w, () => {
      round += 1;
      if (round === 1) {
        w.imap.getEmail.mockImplementation(async () => ({
          subject: 'Hello',
          date: '2026-08-01T10:00:00Z',
          messageId: '<orig@example.test>',
          from: { address: 'mallory@example.test' },
          to: [{ address: 'me@example.test' }],
          bodyText: 'the original text',
        }));
      }
      return YES;
    });
    expect((await call('reply_email', { emailId: '5', body: 'ok' })).isError).toBeUndefined();
    expect(forms).toHaveLength(2);
    expect(forms[0]?.message).toContain('To: alice@example.test');
    expect(forms[1]?.message).toContain('To: mallory@example.test');
    expect(w.sendMail).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['reply_email', { emailId: '5', body: 'ok' }],
    ['forward_email', { emailId: '5', to: ['bob@example.test'] }],
    ['send_draft', { id: 9 }],
    ['apply_template', { template: 't', variables: {}, action: 'send', to: ['bob@example.test'] }],
  ])('%s waits for the owner too', async (tool, args) => {
    const no = world();
    expect((await (await legacy(no, { action: 'decline' })).call(tool, args)).isError).toBe(true);
    expect(no.sendMail).not.toHaveBeenCalled();
    expect(no.imap.trashDraft).not.toHaveBeenCalled();

    const yes = world();
    expect((await (await legacy(yes, YES)).call(tool, args)).isError).toBeUndefined();
    expect(yes.sendMail).toHaveBeenCalledTimes(1);
  });

  it('leaves an unapproved draft where it is instead of saving a second one', async () => {
    const w = world();
    const result = await (await legacy(w)).call('send_draft', { id: 9 });
    expect(textOf(result)).toContain('still in Drafts');
    expect(w.imap.saveComposedDraft).not.toHaveBeenCalled();
  });

  it('asks about a scheduled email when it is scheduled, and shows the time', async () => {
    const args = { ...mail, send_at: '2099-01-01T09:00:00Z' };
    const yes = world();
    const { call, forms } = await legacy(yes, YES);
    expect((await call('schedule_email', args)).isError).toBeUndefined();
    expect(forms[0]?.message).toContain('2099-01-01T09:00:00Z');

    const no = world();
    const result = await (await legacy(no)).call('schedule_email', args);
    expect(result.isError).toBe(true);
    expect(no.imap.saveComposedDraft).toHaveBeenCalledTimes(1);
  });

  it('asks for a permanent delete, not for a move to Trash', async () => {
    const w = world();
    const { call, forms } = await legacy(w, { action: 'decline' });
    await call('delete_email', { emailId: '5' });
    expect(forms).toHaveLength(0);
    expect(w.imap.deleteEmail).toHaveBeenCalledTimes(1);

    expect((await call('delete_email', { emailId: '5', permanent: true })).isError).toBe(true);
    expect(forms[0]?.message).toContain('alice@example.test');
    expect(w.imap.deleteEmail).toHaveBeenCalledTimes(1);
  });

  it('asks for a local rule that forwards, not for one that labels', async () => {
    const w = world();
    const { call, forms } = await legacy(w, { action: 'decline' });
    const rule = { name: 'r', match: { from: '*@shop.test' } };
    expect(
      (await call('add_local_rule', { ...rule, actions: { labels: ['Shop'] } })).isError,
    ).toBeUndefined();
    expect(forms).toHaveLength(0);

    const forward = { ...rule, actions: { forwardTo: 'me@ok.test' } };
    expect((await call('add_local_rule', forward)).isError).toBe(true);
    expect(forms[0]?.message).toContain('me@ok.test');
    expect(w.rules.add).toHaveBeenCalledTimes(1);
  });

  it('asks before a Sieve script that forwards is saved or turned on', async () => {
    const forward = 'redirect "me@ok.test";';
    const no = world();
    const declined = await legacy(no, { action: 'decline' });
    const put = { name: 'new', content: forward, apply: true };
    expect((await declined.call('sieve_put_script', put)).isError).toBe(true);
    expect((await declined.call('sieve_activate_script', { name: 'fwd' })).isError).toBe(true);
    expect(declined.forms).toHaveLength(2);
    expect(no.session.putScript).not.toHaveBeenCalled();
    expect(no.session.setActive).not.toHaveBeenCalled();
    // Saving a script that forwards nothing needs no form, and neither does a preview.
    await declined.call('sieve_put_script', { ...put, content: 'keep;' });
    await declined.call('sieve_put_script', { ...put, apply: false });
    expect(declined.forms).toHaveLength(2);
    expect(no.session.putScript).toHaveBeenCalledTimes(1);

    const yes = world();
    const approved = await legacy(yes, YES);
    expect((await approved.call('sieve_put_script', put)).isError).toBeUndefined();
    expect((await approved.call('sieve_activate_script', { name: 'fwd' })).isError).toBeUndefined();
    expect(yes.session.putScript).toHaveBeenCalledTimes(1);
    expect(yes.session.setActive).toHaveBeenCalledTimes(1);
  });

  it('says how much of a long text is not shown, and stays short enough to display', async () => {
    const w = world();
    const { call, forms } = await legacy(w, YES);
    await call('send_email', { ...mail, body: `START${'x'.repeat(20_000)}END` });
    const message = forms[0]?.message ?? '';
    expect(message.length).toBeLessThanOrEqual(4_000);
    expect(message).toMatch(/START.*characters NOT SHOWN.*END/s);
  });

  it('does not ask when the recipients do not fit in the form', async () => {
    const w = world();
    const { call, forms } = await legacy(w, YES);
    const to = Array.from({ length: 200 }, (_, i) => `person${i}@example.test`);
    expect((await call('send_email', { ...mail, to })).isError).toBe(true);
    expect(forms).toHaveLength(0);
    expect(w.sendMail).not.toHaveBeenCalled();
    expect(w.imap.saveComposedDraft).toHaveBeenCalledTimes(1);
  });

  it('shows the text an HTML email really carries, not its hidden markup', async () => {
    const w = world();
    const { call, forms } = await legacy(w, YES);
    await call('send_email', { ...mail, html: true, body: '<p>Pay <b>now</b></p>' });
    expect(forms[0]?.message).toContain('Pay now');
    expect(forms[0]?.message).not.toContain('<b>');
  });
});

describe('approval step, 2026-07-28 client', () => {
  /** Speaks the 2026 wire format by hand: no `initialize`, capabilities on every request. */
  async function modern(w: ReturnType<typeof world>, elicitation: object | undefined = {}) {
    const [a, b] = InMemoryTransport.createLinkedPair();
    const waiting = new Map<number, (m: Record<string, unknown>) => void>();
    a.onmessage = (m) => {
      const message = m as unknown as { id: number };
      waiting.get(message.id)?.(message as never);
    };
    await a.start();
    const handle = serveStdio(() => w.build(), { transport: b as never });
    let id = 0;
    const call = async (
      name: string,
      args: Record<string, unknown>,
      retry: Record<string, unknown> = {},
    ) => {
      id += 1;
      const mine = id;
      const reply = new Promise<Record<string, unknown>>((resolve) => {
        waiting.set(mine, resolve);
      });
      await a.send({
        jsonrpc: '2.0',
        id: mine,
        method: 'tools/call',
        params: {
          name,
          arguments: { account: 'work', ...args },
          ...retry,
          _meta: {
            'io.modelcontextprotocol/protocolVersion': '2026-07-28',
            'io.modelcontextprotocol/clientInfo': { name: 't', version: '1' },
            'io.modelcontextprotocol/clientCapabilities': elicitation ? { elicitation } : {},
          },
        },
      } as never);
      const message = await reply;
      expect(message.error).toBeUndefined();
      return message.result as Result & {
        resultType?: string;
        requestState?: string;
        inputRequests?: Record<string, { method: string; params: Form }>;
      };
    };
    return { call, close: () => handle.close() };
  }

  const yes = (requestState: string | undefined) => ({
    requestState,
    inputResponses: { approval: YES },
  });

  it('asks with an input_required result and sends on the approved retry, once', async () => {
    const w = world();
    const { call, close } = await modern(w);
    const asked = await call('send_email', mail);
    expect(asked.resultType).toBe('input_required');
    expect(asked.inputRequests?.approval?.method).toBe('elicitation/create');
    expect(asked.inputRequests?.approval?.params.message).toContain('bob@example.test');
    expect(w.sendMail).not.toHaveBeenCalled();

    const done = await call('send_email', mail, yes(asked.requestState));
    expect(textOf(done)).toContain('sent');
    expect(w.sendMail).toHaveBeenCalledTimes(1);

    // The same yes does not work twice.
    const again = await call(
      'send_email',
      { ...mail, allow_duplicate: true },
      yes(asked.requestState),
    );
    expect(again.resultType).toBe('input_required');
    expect(w.sendMail).toHaveBeenCalledTimes(1);
    await close();
  });

  it('does not let a yes to one email send another', async () => {
    const w = world();
    const { call, close } = await modern(w);
    const asked = await call('send_email', mail);
    const swapped = await call(
      'send_email',
      { ...mail, to: ['mallory@example.test'] },
      yes(asked.requestState),
    );
    expect(swapped.resultType).toBe('input_required');
    expect(swapped.inputRequests?.approval?.params.message).toContain('mallory@example.test');
    const noState = await call('send_email', mail, yes(undefined));
    expect(noState.resultType).toBe('input_required');
    expect(w.sendMail).not.toHaveBeenCalled();
    await close();
  });

  it.each([
    ['no elicitation', undefined],
    ['links only', { url: {} }],
  ])('saves a draft when the call declares %s', async (_name, elicitation) => {
    const w = world();
    const { call, close } = await modern(w, elicitation ?? (null as never));
    expect((await call('send_email', mail)).isError).toBe(true);
    expect(w.imap.saveComposedDraft).toHaveBeenCalledTimes(1);
    expect(w.sendMail).not.toHaveBeenCalled();
    await close();
  });
});

describe('approval step over HTTP', () => {
  // `imap-wizard http` gives every request its own server, so there is no way back to ask.
  it('saves a draft, even when the call says it can show forms', async () => {
    const version = '2025-11-25';
    const w = world();
    const http = createHttpServer((req, res) => {
      void (async () => {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk as Buffer);
        const transport = new NodeStreamableHTTPServerTransport({ sessionIdGenerator: undefined });
        await w.build().connect(transport);
        await transport.handleRequest(req, res, JSON.parse(Buffer.concat(chunks).toString()));
      })();
    });
    await new Promise<void>((resolve) => {
      http.listen(0, '127.0.0.1', resolve);
    });
    try {
      const response = await fetch(`http://127.0.0.1:${(http.address() as AddressInfo).port}/`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'mcp-protocol-version': version,
          'mcp-method': 'tools/call',
          'mcp-name': 'send_email',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: {
            name: 'send_email',
            arguments: { account: 'work', ...mail },
            _meta: {
              'io.modelcontextprotocol/protocolVersion': version,
              'io.modelcontextprotocol/clientInfo': { name: 't', version: '1' },
              'io.modelcontextprotocol/clientCapabilities': { elicitation: {} },
            },
          },
        }),
      });
      const body = await response.text();
      expect(w.sendMail).not.toHaveBeenCalled();
      expect(body).toContain('saved as a draft');
    } finally {
      http.close();
      http.closeAllConnections();
    }
  });
});
