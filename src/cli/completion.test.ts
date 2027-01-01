import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { generateCompletion } from './completion.js';

const ENTRY = fileURLToPath(new URL('../main.ts', import.meta.url));

describe('shell completion', () => {
  it('includes every top-level command listed by help', () => {
    const result = spawnSync(process.execPath, ['--import', 'tsx', ENTRY, 'help'], {
      encoding: 'utf8',
      env: { ...process.env, SHELL: '/bin/zsh' },
    });
    expect(result.status).toBe(0);
    const commandBlock = result.stdout.match(/Commands:\n([\s\S]*?)\n\nExamples:/)?.[1] ?? '';
    const commands = commandBlock
      .split('\n')
      .map((line) => line.trim().match(/^([a-z][a-z0-9-]*)\s{2,}/)?.[1])
      .filter((command): command is string => command !== undefined);
    expect(commands.length).toBeGreaterThan(0);
    const scripts = [
      generateCompletion('zsh'),
      generateCompletion('bash'),
      generateCompletion('fish'),
    ];
    for (const command of commands) {
      for (const script of scripts) expect(script).toContain(command);
    }
  });

  it('prints the requested shell script and uses SHELL when omitted', () => {
    const explicit = spawnSync(process.execPath, ['--import', 'tsx', ENTRY, 'completion', 'bash'], {
      encoding: 'utf8',
      env: { ...process.env, SHELL: '/bin/zsh' },
    });
    const detected = spawnSync(process.execPath, ['--import', 'tsx', ENTRY, 'completion'], {
      encoding: 'utf8',
      env: { ...process.env, SHELL: '/usr/bin/fish' },
    });
    expect(explicit.status).toBe(0);
    expect(explicit.stdout).toContain('complete -F _imap_wizard imap-wizard');
    expect(detected.status).toBe(0);
    expect(detected.stdout).toContain('complete -c imap-wizard');
  });

  it('keeps the hidden account helper silent when config cannot be read', async () => {
    const configHome = await fs.mkdtemp(path.join(os.tmpdir(), 'imap-wizard-completion-'));
    try {
      const result = spawnSync(
        process.execPath,
        ['--import', 'tsx', ENTRY, '__complete', 'accounts'],
        {
          encoding: 'utf8',
          env: {
            ...process.env,
            XDG_CONFIG_HOME: configHome,
            MCP_EMAIL_ADDRESS: '',
            MCP_EMAIL_PASSWORD: '',
          },
        },
      );
      expect(result.status).toBe(0);
      expect(result.stdout).toBe('');
      expect(result.stderr).toBe('');
    } finally {
      await fs.rm(configHome, { recursive: true, force: true });
    }
  });

  it('keeps shell metacharacters in account names as plain completion text', async () => {
    const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'imap-wizard-completion-safe-'));
    const marker = path.join(temp, 'ran');
    const accountNames = ['name with spaces', `quote' $(touch ${marker})`];
    const script = `${generateCompletion('bash')}\nimap-wizard() { printf '%s\\n' "$ACCOUNT_ONE" "$ACCOUNT_TWO"; }\nCOMP_WORDS=(imap-wizard test '')\nCOMP_CWORD=2\n_imap_wizard\nprintf '%s\\n' "\${COMPREPLY[@]}"\n`;
    const result = spawnSync('bash', ['-c', script], {
      encoding: 'utf8',
      env: { ...process.env, ACCOUNT_ONE: accountNames[0], ACCOUNT_TWO: accountNames[1] },
    });
    expect(result.status).toBe(0);
    expect(result.stdout.trimEnd().split('\n')).toEqual(accountNames);
    await expect(fs.access(marker)).rejects.toThrow();
    await fs.rm(temp, { recursive: true, force: true });
  });
});
