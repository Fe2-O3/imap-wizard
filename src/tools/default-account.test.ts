import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import createServer from '../server.js';
import acceptDefaultAccount, { resolveDefaultAccount } from './default-account.js';
import { acceptIdAliases } from './id-aliases.js';

describe('resolveDefaultAccount', () => {
  it('uses the setting, then the only account, and never guesses', () => {
    expect(resolveDefaultAccount(['a', 'b'], 'b')).toEqual({ account: 'b' });
    expect(resolveDefaultAccount(['a'], undefined)).toEqual({ account: 'a' });
    expect(resolveDefaultAccount(['a', 'b'], undefined)).toEqual({
      error: 'Say which account to use. Available: a, b',
    });
    expect(resolveDefaultAccount([], undefined)).toHaveProperty('error');
  });

  it('reports a default that names no account, even when only one exists', () => {
    expect(resolveDefaultAccount(['a'], 'gone')).toEqual({
      error: 'default_account "gone" is not a configured account. Available: a',
    });
  });
});

describe('acceptDefaultAccount', () => {
  async function setup(names: string[], defaultAccount?: string) {
    const seen = vi.fn();
    const server = createServer();
    // The same chain as the real server: tools, then this view, then the id names.
    const view = acceptDefaultAccount(acceptIdAliases(server), () => names, defaultAccount);
    const handler = async (args: unknown) => {
      seen(args);
      return { content: [{ type: 'text' as const, text: 'ok' }] };
    };
    view.registerTool(
      'needs_account',
      { inputSchema: z.object({ account: z.string().describe('Account name'), id: z.string() }) },
      handler,
    );
    view.registerTool(
      'all_accounts',
      { inputSchema: z.object({ account: z.string().optional().describe('Omit for all') }) },
      handler,
    );
    const client = new Client({ name: 'default-account-test', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([
      client.connect(clientTransport as never),
      server.connect(serverTransport as never),
    ]);
    const call = async (name: string, args: Record<string, unknown>) =>
      client.callTool({ name, arguments: args });
    return { client, call, seen };
  }

  it('publishes account as optional, and says when to leave it out', async () => {
    const { client } = await setup(['personal']);
    const tools = new Map((await client.listTools()).tools.map((t) => [t.name, t.inputSchema]));
    expect(tools.get('needs_account')?.required).toEqual(['id']);
    expect(tools.get('needs_account')?.properties?.account).toEqual({
      type: 'string',
      description: 'Account name. Omit for the default or only account.',
    });
    expect(tools.get('all_accounts')?.properties?.account).toEqual({
      type: 'string',
      description: 'Omit for all',
    });
  });

  it('fills in the account before the tool runs, and keeps the other id names working', async () => {
    const { call, seen } = await setup(['personal', 'work'], 'work');
    await call('needs_account', { emailId: 7 });
    await call('needs_account', { account: '', id: '8' });
    expect(seen.mock.calls).toEqual([
      [{ account: 'work', id: '7' }],
      [{ account: 'work', id: '8' }],
    ]);
  });

  it('fails with the account names instead of choosing one', async () => {
    const { call, seen } = await setup(['personal', 'work']);
    const result = await call('needs_account', { id: '7' });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain('Available: personal, work');
    expect(seen).not.toHaveBeenCalled();
  });

  it('passes a wrong name on as it is, never the default', async () => {
    const { call, seen } = await setup(['personal'], 'personal');
    await call('needs_account', { account: 'typo', id: '7' });
    expect(seen).toHaveBeenCalledWith({ account: 'typo', id: '7' });
  });

  it('leaves a tool whose account was optional alone', async () => {
    const { call, seen } = await setup(['personal'], 'personal');
    await call('all_accounts', {});
    expect(seen).toHaveBeenCalledWith({});
  });
});
