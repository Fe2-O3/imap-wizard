/**
 * A config that chooses no tools used to get all 61. It now gets the groups
 * setup starts with. Any explicit choice, "full" included, works as before.
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { currentGroups, describeChoice } from '../cli/tools-commands.js';
import { allowedTools, DEFAULT_TOOL_GROUPS } from '../tools/toolsets.js';
import { loadConfig, loadRawConfig } from './loader.js';

const ACCOUNT = `
[[accounts]]
name = "test"
email = "test@example.com"
password = "secret"

[accounts.imap]
host = "imap.example.com"

[accounts.smtp]
host = "smtp.example.com"
`;

describe('tools when the config chooses none', () => {
  let dir: string;
  let file: string;
  let saved: Record<string, string | undefined>;
  let stderr: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'email-mcp-default-tools-'));
    file = path.join(dir, 'config.toml');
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
    await fs.rm(dir, { recursive: true, force: true });
  });

  const load = async (settings: string) => {
    await fs.writeFile(file, `${settings}\n${ACCOUNT}`, { mode: 0o600 });
    return (await loadConfig(file)).settings;
  };

  it('uses the groups setup starts with, and marks the choice as a default', async () => {
    const settings = await load('');
    expect(settings.tools).toEqual([...DEFAULT_TOOL_GROUPS]);
    expect(settings.toolsDefaulted).toBe(true);
    const tools = allowedTools(settings.toolset, settings.tools);
    expect(tools?.has('get_email')).toBe(true);
    expect(tools?.has('save_draft')).toBe(true);
    expect(tools?.has('send_email')).toBe(false);
    expect(tools?.has('delete_email')).toBe(false);
    expect(tools?.has('sieve_put_script')).toBe(false);
  });

  it('does the same for a [settings] section that names other things only', async () => {
    const settings = await load('[settings]\nrate_limit = 5');
    expect(settings.toolsDefaulted).toBe(true);
  });

  it('toolset = "full" still gives every tool', async () => {
    const settings = await load('[settings]\ntoolset = "full"');
    expect(settings.toolset).toBe('full');
    expect(settings.tools).toBeUndefined();
    expect(settings.toolsDefaulted).toBeUndefined();
    expect(allowedTools(settings.toolset, settings.tools)).toBeNull();
  });

  it.each(['core', 'minimal'] as const)('toolset = "%s" works as before', async (toolset) => {
    const settings = await load(`[settings]\ntoolset = "${toolset}"`);
    expect(settings.toolset).toBe(toolset);
    expect(settings.tools).toBeUndefined();
  });

  it('an explicit tools list is used as given', async () => {
    const settings = await load('[settings]\ntools = ["send"]');
    expect(settings.tools).toEqual(['send']);
    expect(settings.toolsDefaulted).toBeUndefined();
  });

  it('keeps the sign-in code tool for a config that already turned it on', async () => {
    const settings = await load('[settings.verification]\nenabled = true');
    expect(settings.tools).toEqual([...DEFAULT_TOOL_GROUPS, 'codes']);
  });

  it('MCP_EMAIL_TOOLSET=full in the client entry is an explicit choice', async () => {
    process.env.MCP_EMAIL_TOOLSET = 'full';
    const settings = await load('');
    expect(settings.toolsDefaulted).toBeUndefined();
    expect(allowedTools(settings.toolset, settings.tools)).toBeNull();
  });

  it('`imap-wizard tools` shows the starting set, not "full"', async () => {
    await fs.writeFile(file, ACCOUNT, { mode: 0o600 });
    const raw = await loadRawConfig(file);
    expect(currentGroups(raw.settings)).toEqual([...DEFAULT_TOOL_GROUPS]);
    expect(describeChoice(raw.settings)).toContain('the starting set');
    expect(describeChoice(raw.settings)).toContain('29 of');
  });
});
