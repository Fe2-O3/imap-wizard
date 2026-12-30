/**
 * With no usable configuration the stdio server used to exit, and an AI app
 * showed "failed to connect" with no reason. It now serves one tool that says
 * what is wrong, and still ends when the client closes the pipe.
 */

import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { afterEach, describe, expect, it } from 'vitest';

import { ConfigInvalidError, ConfigMissingError } from './config/config-error.js';
import { loadConfig } from './config/loader.js';
import { buildSetupNeededServer, setupNeededText } from './setup-needed.js';

const ENTRY = fileURLToPath(new URL('./main.ts', import.meta.url));
const BUDGET_MS = 20_000;

async function connect(err: unknown): Promise<Client> {
  const client = new Client({ name: 'setup-needed-test', version: '1.0.0' }, { capabilities: {} });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([
    client.connect(clientTransport as never),
    buildSetupNeededServer(err).connect(serverTransport as never),
  ]);
  return client;
}

describe('setup-needed server', () => {
  it('offers only list_accounts, and it tells the assistant which command to run', async () => {
    const client = await connect(new ConfigMissingError('/home/me/.config/email-mcp/config.toml'));
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toEqual(['list_accounts']);

    const result = await client.callTool({ name: 'list_accounts', arguments: {} });
    expect(result.isError).toBe(true);
    const text = (result.content as { text: string }[])[0]?.text ?? '';
    expect(text).toContain('npx -y imap-wizard account add');
    expect(text).toContain('restart this app');
    expect(client.getInstructions()).toContain('npx -y imap-wizard account add');
    await client.close();
  });

  it('names the bad lines of an invalid config and points at config validate', () => {
    const text = setupNeededText(
      new ConfigInvalidError('/x/config.toml', ['accounts.0.email: Invalid email address']),
    );
    expect(text).toContain('/x/config.toml');
    expect(text).toContain('accounts.0.email: Invalid email address');
    expect(text).toContain('config validate');
    expect(text).not.toContain('account add');
  });

  it('passes on any other load error in its own words', () => {
    const text = setupNeededText(new Error('MCP_EMAIL_READ_ONLY="enabled" is not a yes/no value.'));
    expect(text).toContain('MCP_EMAIL_READ_ONLY="enabled" is not a yes/no value.');
  });
});

describe('config errors are readable', () => {
  let dir: string | undefined;
  afterEach(async () => {
    if (dir) await fs.rm(dir, { recursive: true, force: true });
    dir = undefined;
  });

  it('a schema failure lists each problem on a line instead of dumping JSON', async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'email-mcp-cfgerr-'));
    const file = path.join(dir, 'config.toml');
    await fs.writeFile(
      file,
      '[[accounts]]\nname = "a"\nemail = "not-an-address"\npassword = "x"\n[accounts.imap]\nhost = "i.example.com"\n[accounts.smtp]\nhost = "s.example.com"\n',
      { mode: 0o600 },
    );
    const err = await loadConfig(file).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConfigInvalidError);
    const { message } = err as Error;
    expect(message).toContain(file);
    expect(message).toContain('accounts.0.email:');
    expect(message).not.toContain('"code"');
  });

  it('a missing config is its own error, with the path', async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'email-mcp-cfgerr-'));
    const saved: Record<string, string | undefined> = {};
    for (const key of ['MCP_EMAIL_ADDRESS', 'MCP_EMAIL_IMAP_HOST', 'MCP_EMAIL_SMTP_HOST']) {
      saved[key] = process.env[key];
      delete process.env[key];
    }
    try {
      const file = path.join(dir, 'none.toml');
      const err = await loadConfig(file).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ConfigMissingError);
      expect((err as Error).message).toContain(file);
    } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value !== undefined) process.env[key] = value;
      }
    }
  });
});

describe('stdio process with no configuration', () => {
  let child: ChildProcessWithoutNullStreams | undefined;
  let sandbox: string | undefined;

  afterEach(async () => {
    if (child?.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    child = undefined;
    if (sandbox) await fs.rm(sandbox, { recursive: true, force: true });
    sandbox = undefined;
  });

  it(
    'answers the handshake and a tool call, then exits when stdin closes',
    async () => {
      sandbox = await fs.mkdtemp(path.join(os.tmpdir(), 'email-mcp-nosetup-'));
      const env: NodeJS.ProcessEnv = { ...process.env };
      for (const key of Object.keys(env)) {
        if (key.startsWith('MCP_EMAIL_')) delete env[key];
      }
      child = spawn(process.execPath, ['--import', 'tsx', ENTRY, 'stdio'], {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: {
          ...env,
          XDG_CONFIG_HOME: path.join(sandbox, 'config'),
          XDG_DATA_HOME: path.join(sandbox, 'data'),
          XDG_STATE_HOME: path.join(sandbox, 'state'),
          XDG_CACHE_HOME: path.join(sandbox, 'cache'),
        },
      });
      const proc = child;
      const send = (message: unknown): void => {
        proc.stdin.write(`${JSON.stringify(message)}\n`);
      };

      const reply = await new Promise<string>((resolve, reject) => {
        let stdout = '';
        let initialized = false;
        const timer = setTimeout(
          () => reject(new Error(`no reply; stdout:\n${stdout}`)),
          BUDGET_MS,
        );
        proc.stdout.on('data', (chunk: Buffer) => {
          stdout += chunk.toString();
          if (!initialized && stdout.includes('"id":1')) {
            initialized = true;
            send({ jsonrpc: '2.0', method: 'notifications/initialized' });
            send({
              jsonrpc: '2.0',
              id: 2,
              method: 'tools/call',
              params: { name: 'list_accounts', arguments: {} },
            });
          }
          const line = stdout.split('\n').find((l) => l.includes('"id":2'));
          if (line) {
            clearTimeout(timer);
            resolve(line);
          }
        });
        proc.once('exit', (code) => reject(new Error(`exited early with code ${code}`)));
        send({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2024-11-05',
            capabilities: {},
            clientInfo: { name: 'no-setup-test', version: '1.0.0' },
          },
        });
      });
      expect(reply).toContain('imap-wizard account add');

      proc.removeAllListeners('exit');
      const exited = new Promise<number>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error('still running after stdin closed')),
          BUDGET_MS,
        );
        proc.once('exit', (code) => {
          clearTimeout(timer);
          resolve(code ?? -1);
        });
      });
      proc.stdin.end();
      await expect(exited).resolves.toBe(0);
    },
    BUDGET_MS * 3,
  );
});
