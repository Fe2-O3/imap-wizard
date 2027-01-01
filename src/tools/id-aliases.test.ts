import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import createServer from '../server.js';
import type ImapService from '../services/imap.service.js';
import { acceptDefaultAccount, acceptIdAliases, normalizeIdArguments } from './id-aliases.js';
import { resolveThreadMessageId } from './thread.tool.js';

describe('normalizeIdArguments', () => {
  it('moves an alias to the name the tool declares', () => {
    expect(normalizeIdArguments(['account', 'emailId'], { account: 'a', id: '5' })).toEqual({
      account: 'a',
      emailId: '5',
    });
    expect(normalizeIdArguments(['account', 'id'], { account: 'a', emailId: '5' })).toEqual({
      account: 'a',
      id: '5',
    });
    expect(normalizeIdArguments(['account', 'email_id'], { account: 'a', emailId: '5' })).toEqual({
      account: 'a',
      email_id: '5',
    });
  });

  it('never replaces a value given under the declared name', () => {
    expect(normalizeIdArguments(['emailId'], { emailId: '5', id: '9' })).toEqual({
      emailId: '5',
      id: '9',
    });
  });

  it('does not guess between two different aliases', () => {
    const args = { id: '1', email_id: '2' };
    expect(normalizeIdArguments(['emailId'], args)).toEqual(args);
  });

  it('turns a numeric id into the string the schema wants, in ids lists too', () => {
    expect(normalizeIdArguments(['emailId'], { emailId: 48 })).toEqual({ emailId: '48' });
    expect(normalizeIdArguments(['ids'], { ids: [1, '2', 3] })).toEqual({ ids: ['1', '2', '3'] });
  });

  it('leaves a tool with no email id alone', () => {
    const args = { id: 5, name: 'x' };
    expect(normalizeIdArguments(['name'], args)).toBe(args);
  });

  it('leaves values it cannot use for the schema to reject', () => {
    expect(normalizeIdArguments(['emailId'], { emailId: 1.5 })).toEqual({ emailId: 1.5 });
    expect(normalizeIdArguments(['emailId'], 'nope')).toBe('nope');
    expect(normalizeIdArguments(['emailId'], { account: 'a' })).toEqual({ account: 'a' });
  });
});

describe('acceptIdAliases', () => {
  async function serverWith(): Promise<{ client: Client; seen: unknown[] }> {
    const seen: unknown[] = [];
    const server = createServer();
    acceptIdAliases(server).registerTool(
      'get_email',
      {
        description: 'test',
        inputSchema: z.object({
          account: z.string(),
          emailId: z.string().describe('Email ID'),
          mailbox: z.string().default('INBOX'),
        }),
      },
      async (args) => {
        seen.push(args);
        return { content: [{ type: 'text' as const, text: 'ok' }] };
      },
    );
    const client = new Client({ name: 'alias-test', version: '1.0.0' }, { capabilities: {} });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([
      client.connect(clientTransport as never),
      server.connect(serverTransport as never),
    ]);
    return { client, seen };
  }

  it('publishes the same schema as an unwrapped tool', async () => {
    const { client } = await serverWith();
    const [tool] = (await client.listTools()).tools;
    expect(tool?.inputSchema.required).toEqual(['account', 'emailId']);
    expect(Object.keys(tool?.inputSchema.properties ?? {})).toEqual([
      'account',
      'emailId',
      'mailbox',
    ]);
    await client.close();
  });

  it('accepts id and a number where the schema says emailId and string', async () => {
    const { client, seen } = await serverWith();
    const result = await client.callTool({ name: 'get_email', arguments: { account: 'a', id: 7 } });
    expect(result.isError).toBeFalsy();
    expect(seen).toEqual([{ account: 'a', emailId: '7', mailbox: 'INBOX' }]);
    await client.close();
  });

  it('still rejects a call with no id at all', async () => {
    const { client, seen } = await serverWith();
    const result = await client.callTool({ name: 'get_email', arguments: { account: 'a' } });
    expect(result.isError).toBe(true);
    expect(seen).toEqual([]);
    await client.close();
  });
});

describe('acceptDefaultAccount', () => {
  async function setup(names: string[], defaultAccount?: string) {
    const seen: unknown[] = [];
    const server = createServer();
    acceptDefaultAccount(server, () => names, defaultAccount).registerTool(
      'required_account',
      {
        inputSchema: z.object({
          account: z.string().describe('Account name. Omit to use the default or only account.'),
        }),
      },
      async (args) => {
        seen.push(args);
        return { content: [{ type: 'text' as const, text: 'ok' }] };
      },
    );
    const client = new Client({ name: 'default-account-test', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([
      client.connect(clientTransport as never),
      server.connect(serverTransport as never),
    ]);
    return { client, seen };
  }

  it('publishes account as optional and fills the only account before the handler', async () => {
    const { client, seen } = await setup(['personal']);
    const [tool] = (await client.listTools()).tools;
    expect(tool?.inputSchema.required).toBeUndefined();
    const result = await client.callTool({ name: 'required_account', arguments: {} });
    expect(result.isError).toBeFalsy();
    expect(seen).toEqual([{ account: 'personal' }]);
    await client.close();
  });

  it('uses a configured account and refuses to guess with several accounts', async () => {
    const configured = await setup(['personal', 'work'], 'work');
    await configured.client.callTool({ name: 'required_account', arguments: {} });
    expect(configured.seen).toEqual([{ account: 'work' }]);
    await configured.client.close();

    const ambiguous = await setup(['personal', 'work']);
    const result = await ambiguous.client.callTool({ name: 'required_account', arguments: {} });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result)).toContain('personal, work');
    expect(ambiguous.seen).toEqual([]);
    await ambiguous.client.close();
  });

  it('rejects unknown names without using the configured default', async () => {
    const { client, seen } = await setup(['personal', 'work'], 'personal');
    const result = await client.callTool({
      name: 'required_account',
      arguments: { account: 'missing' },
    });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result)).toContain('personal, work');
    expect(seen).toEqual([]);
    await client.close();
  });
});

describe('get_thread accepts an email id', () => {
  const imap = (messageId: string | undefined): Pick<ImapService, 'getEmail'> =>
    ({
      getEmail: async (_account: string, id: string) => ({ id, messageId }),
    }) as unknown as Pick<ImapService, 'getEmail'>;

  it('looks up the Message-ID of an email id', async () => {
    await expect(
      resolveThreadMessageId(imap('<a@b>'), 'acct', 'INBOX', '7', undefined),
    ).resolves.toBe('<a@b>');
  });

  it('treats an all-digit message_id as an email id, not as a header to search for', async () => {
    await expect(
      resolveThreadMessageId(imap('<a@b>'), 'acct', 'INBOX', undefined, '7'),
    ).resolves.toBe('<a@b>');
  });

  it('uses a real Message-ID as given, without a lookup', async () => {
    const never = { getEmail: async () => Promise.reject(new Error('must not be called')) };
    await expect(
      resolveThreadMessageId(never as never, 'acct', 'INBOX', undefined, ' <x@y> '),
    ).resolves.toBe('<x@y>');
  });

  it('asks for one of the two when neither is given', async () => {
    await expect(
      resolveThreadMessageId(imap('<a@b>'), 'acct', 'INBOX', undefined, undefined),
    ).rejects.toThrow(/emailId/);
  });

  it('says so when the email has no Message-ID', async () => {
    await expect(
      resolveThreadMessageId(imap(undefined), 'acct', 'INBOX', '7', undefined),
    ).rejects.toThrow(/no Message-ID/);
  });
});
