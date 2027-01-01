import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { COMMANDS, completionScript } from './completion.js';
import runEmailCommand from './email-commands.js';

const ENTRY = fileURLToPath(new URL('../main.ts', import.meta.url));
const TSX = import.meta.resolve('tsx');
const has = (shell: string): boolean => spawnSync(shell, ['-c', 'exit 0']).status === 0;

let dir: string;
let marker: string;

beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'imap-wizard-completion-'));
  marker = path.join(dir, 'ran');
});
afterAll(async () => fs.rm(dir, { recursive: true, force: true }));

function cli(args: string[], env: Record<string, string> = {}) {
  return spawnSync(process.execPath, ['--import', TSX, ENTRY, ...args], {
    encoding: 'utf8',
    env: { ...process.env, XDG_CONFIG_HOME: dir, ...env },
  });
}

describe('the command table', () => {
  it('holds exactly the commands of the help text, with their subcommands', () => {
    const block = /Commands:\n([\s\S]*?)\n\n/.exec(cli(['help']).stdout)?.[1] ?? '';
    const listed = block.split('\n').map((line) => line.trim().split(/\s{2,}/));
    expect(listed.map(([command]) => command)).toEqual(
      expect.arrayContaining(Object.keys(COMMANDS)),
    );
    expect(listed).toHaveLength(Object.keys(COMMANDS).length);
    for (const [command = '', description = ''] of listed) {
      // "(list, add, edit, delete)" in the description names the subcommands.
      const named = /\(([a-z]+(?:, [a-z]+)+)\)$/.exec(description)?.[1]?.split(', ');
      if (named) expect([...(COMMANDS[command]?.subs ?? [])].sort()).toEqual(named.sort());
    }
  });

  it('holds exactly the options each email command documents', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const email = Object.keys(COMMANDS).filter((c) => COMMANDS[c]?.flags && c !== 'http');
    for (const command of email) {
      log.mockClear();
      await runEmailCommand(command, ['--help']);
      // "--account NAME" takes a value, "--json]" does not.
      const usage = [...String(log.mock.calls[0]?.[0]).matchAll(/(--[a-z-]+)( [^[\]-])?/g)];
      const documented = usage.map(([, flag, value]) => `${flag}${value ? '=' : ''}`);
      expect([command, [...(COMMANDS[command]?.flags ?? [])].sort()]).toEqual([
        command,
        documented.sort(),
      ]);
    }
    log.mockRestore();
  });
});

describe('imap-wizard completion', () => {
  it('prints the script for the shell named, or for $SHELL', () => {
    expect(cli(['completion', 'bash'], { SHELL: '/bin/zsh' }).stdout).toBe(
      completionScript('bash'),
    );
    expect(cli(['completion'], { SHELL: '/usr/bin/fish' }).stdout).toBe(completionScript('fish'));
  });

  it('prints nothing to stdout for a shell it does not know', () => {
    const result = cli(['completion'], { SHELL: '/bin/tcsh' });
    expect(result).toMatchObject({ status: 1, stdout: '' });
    expect(result.stderr).toContain('zsh|bash|fish');
  });

  it('prints scripts that each shell installed here can parse', async () => {
    for (const shell of ['zsh', 'bash', 'fish'].filter(has)) {
      const file = path.join(dir, `script.${shell}`);
      await fs.writeFile(file, completionScript(shell) ?? '');
      const { status, stderr } = spawnSync(shell, ['-n', file], { encoding: 'utf8' });
      expect({ shell, status, stderr }).toEqual({ shell, status: 0, stderr: '' });
    }
  });
});

describe('account names', () => {
  const account = (name: string): string => `[[accounts]]
name = ${JSON.stringify(name)}
email = "a@example.com"
password_command = "touch ${marker}"
imap = { host = "imap.example.com" }
smtp = { host = "smtp.example.com" }
`;

  it('prints names only: no password command runs, no control character gets out', async () => {
    await fs.mkdir(path.join(dir, 'email-mcp'), { recursive: true });
    const file = path.join(dir, 'email-mcp', 'config.toml');
    await fs.writeFile(file, [account('work'), account('two words'), account('a\nb')].join('\n'));
    expect(cli(['__complete', 'accounts'])).toMatchObject({
      status: 0,
      stdout: 'work\ntwo words\n',
      stderr: '',
    });
    await expect(fs.access(marker)).rejects.toThrow();
  });

  it('is silent without a config and with a broken one', async () => {
    const file = path.join(dir, 'email-mcp', 'config.toml');
    const silent = { status: 0, stdout: '', stderr: '' };
    await fs.rm(file, { force: true });
    expect(cli(['__complete', 'accounts'])).toMatchObject(silent);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, 'password = "secret');
    expect(cli(['__complete', 'accounts'])).toMatchObject(silent);
  });

  /** What bash puts on the command line for these words, the last one being typed. */
  function bashOffers(names: string[], ...words: string[]): string[] {
    const script = `${completionScript('bash')}
imap-wizard() { printf '%s\\n' "$NAMES"; }
COMP_WORDS=(imap-wizard "$@"); COMP_CWORD=$#
_imap_wizard
printf '%s\\n' "\${COMPREPLY[@]}"`;
    const env = { ...process.env, NAMES: names.join('\n') };
    const { stdout } = spawnSync('bash', ['-c', script, 'bash', ...words], {
      encoding: 'utf8',
      env,
    });
    return stdout.trimEnd().split('\n');
  }

  it.runIf(has('bash'))('are inserted by bash as text, whatever is in them', () => {
    const names = ['two words', `it's`, `$(touch ${marker})`, '`id`; ls'];
    const offered = bashOffers(names, 'test', '');
    const typedBack = spawnSync('bash', ['-c', `printf '%s\\n' ${offered.join(' ')}`], {
      encoding: 'utf8',
    });
    expect(typedBack.stdout.trimEnd().split('\n')).toEqual(names);
    expect(spawnSync('ls', [marker]).status).not.toBe(0);
  });

  it.runIf(has('bash'))('are offered by bash where an account goes, and only there', () => {
    expect(bashOffers(['work'], 'list', '--account', '')).toEqual(['work']);
    expect(bashOffers(['work'], 'account', 'edit', 'w')).toEqual(['work']);
    expect(bashOffers(['work', 'my mail'], 'test', 'my\\ m')).toEqual(['my\\ mail']);
    expect(bashOffers(['work'], 'account', '')).toEqual(['list', 'add', 'edit', 'delete']);
    expect(bashOffers(['work'], 'account', 'list', '')).toEqual(['']);
    expect(bashOffers(['work'], 'list', '--un')).toEqual(['--unread']);
  });
});
