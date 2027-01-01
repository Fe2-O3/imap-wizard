/**
 * An MCP client entry can carry MCP_EMAIL_READ_ONLY in its "env" block while
 * the account lives in config.toml. It used to be ignored without a word
 * whenever the file existed, so an entry its owner believed was read-only ran
 * with every write tool. Other variables stay ignored, but are now named.
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { loadConfig } from './loader.js';

const TOML = `
[settings]
read_only = false
tools = ["drafts", "send"]

[[accounts]]
name = "test"
email = "test@example.com"
password = "secret"

[accounts.imap]
host = "imap.example.com"

[accounts.smtp]
host = "smtp.example.com"
`;

describe('environment switches beside a config file', () => {
  let tmpDir: string;
  let file: string;
  let saved: Record<string, string | undefined>;
  let stderr: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'email-mcp-env-'));
    file = path.join(tmpDir, 'config.toml');
    await fs.writeFile(file, TOML, { mode: 0o600 });
    saved = {};
    for (const key of Object.keys(process.env).filter((k) => k.startsWith('MCP_EMAIL_'))) {
      saved[key] = process.env[key];
      delete process.env[key];
    }
    stderr = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(async () => {
    for (const key of Object.keys(process.env).filter((k) => k.startsWith('MCP_EMAIL_'))) {
      delete process.env[key];
    }
    Object.assign(process.env, saved);
    stderr.mockRestore();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  const printed = (): string =>
    stderr.mock.calls.map((call: unknown[]) => String(call[0])).join('\n');

  it('changes nothing and prints nothing when no variable is set', async () => {
    const config = await loadConfig(file);
    expect(config.settings.readOnly).toBe(false);
    expect(config.settings.tools).toEqual(['drafts', 'send']);
    expect(printed()).toBe('');
  });

  it('MCP_EMAIL_READ_ONLY=true turns read-only on over a file that says false', async () => {
    process.env.MCP_EMAIL_READ_ONLY = 'true';
    const config = await loadConfig(file);
    expect(config.settings.readOnly).toBe(true);
    expect(printed()).toContain('MCP_EMAIL_READ_ONLY turns read-only mode on');
  });

  it('MCP_EMAIL_READ_ONLY=false never turns off read-only set in the file', async () => {
    await fs.writeFile(file, TOML.replace('read_only = false', 'read_only = true'));
    process.env.MCP_EMAIL_READ_ONLY = 'false';
    expect((await loadConfig(file)).settings.readOnly).toBe(true);
  });

  it('MCP_EMAIL_REQUIRE_APPROVAL can turn the approval step on beside the file, never off', async () => {
    process.env.MCP_EMAIL_REQUIRE_APPROVAL = 'true';
    expect((await loadConfig(file)).settings.requireApproval).toBe(true);
    expect(printed()).toContain('MCP_EMAIL_REQUIRE_APPROVAL turns the approval step on');
    expect(printed()).not.toContain('not used');

    await fs.writeFile(file, TOML.replace('[settings]', '[settings]\nrequire_approval = true'));
    process.env.MCP_EMAIL_REQUIRE_APPROVAL = 'false';
    expect((await loadConfig(file)).settings.requireApproval).toBe(true);
  });

  it('refuses a read-only value it cannot read, instead of starting read-write', async () => {
    process.env.MCP_EMAIL_READ_ONLY = 'enabled';
    await expect(loadConfig(file)).rejects.toThrow(/MCP_EMAIL_READ_ONLY/);
  });

  it('MCP_EMAIL_TOOLS and MCP_EMAIL_TOOLSET never change what the file chose, and are named', async () => {
    process.env.MCP_EMAIL_TOOLS = 'send,delete,rules';
    process.env.MCP_EMAIL_TOOLSET = 'minimal';
    const config = await loadConfig(file);
    expect(config.settings.tools).toEqual(['drafts', 'send']);
    expect(config.settings.toolset).toBe('full');
    expect(printed()).toContain('MCP_EMAIL_TOOLS, MCP_EMAIL_TOOLSET are set but not used');
  });

  it('names other variables that the file overrides, without printing their values', async () => {
    process.env.MCP_EMAIL_RATE_LIMIT = '3';
    process.env.MCP_EMAIL_PASSWORD = 'hunter2-secret';
    await loadConfig(file);
    const out = printed();
    expect(out).toContain('MCP_EMAIL_PASSWORD, MCP_EMAIL_RATE_LIMIT are set but not used');
    expect(out).not.toContain('hunter2-secret');
  });

  it('with the account in the environment too, settings still come from the file', async () => {
    process.env.MCP_EMAIL_ADDRESS = 'env@example.com';
    process.env.MCP_EMAIL_PASSWORD = 'env-pass';
    process.env.MCP_EMAIL_IMAP_HOST = 'imap.env.com';
    process.env.MCP_EMAIL_SMTP_HOST = 'smtp.env.com';
    process.env.MCP_EMAIL_TOOLS = 'tidy';
    const config = await loadConfig(file);
    expect(config.accounts[0]?.email).toBe('env@example.com');
    expect(config.settings.tools).toEqual(['drafts', 'send']);
  });
});
