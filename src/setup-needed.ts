/**
 * The server a client gets when there is no usable configuration.
 *
 * Exiting was the old answer. An AI app then shows "failed to connect" and
 * nothing else, and the reason sits in a log most people never open. This
 * server has no mail access at all. It offers one tool, `list_accounts` (the
 * call every assistant is told to make first), and that tool explains what is
 * wrong and which command fixes it, so the assistant can pass it on.
 */

import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';

import { ConfigInvalidError, ConfigMissingError } from './config/config-error.js';
import { PKG_NAME, PKG_VERSION } from './server.js';

const RESTART =
  'After that, restart this app (or reconnect the email server in it) so the mail tools load.';

/** What to tell the person, for the error that stopped the config from loading. */
export function setupNeededText(err: unknown): string {
  if (err instanceof ConfigMissingError) {
    return [
      'IMAP Wizard is installed, but no email account is set up yet, so no mail tools are available.',
      'Ask the user to run this in a terminal:',
      '',
      '  npx -y imap-wizard account add',
      '',
      'It asks for their address and password and fills in the server settings for common providers. ' +
        'The password is typed there, never in this chat.',
      RESTART,
    ].join('\n');
  }
  const reason = err instanceof Error ? err.message : String(err);
  const fix =
    err instanceof ConfigInvalidError
      ? 'Ask the user to fix the lines named above in that file. `npx -y imap-wizard config validate` checks it.'
      : 'Ask the user to fix this. `npx -y imap-wizard config validate` checks the config file.';
  return [
    'IMAP Wizard could not load its configuration, so no mail tools are available.',
    '',
    reason,
    '',
    fix,
    RESTART,
  ].join('\n');
}

/** A server with no mail access and one tool that says what to do. */
export function buildSetupNeededServer(err: unknown): McpServer {
  const text = setupNeededText(err);
  const server = new McpServer(
    { name: PKG_NAME, version: PKG_VERSION },
    {
      capabilities: { tools: { listChanged: true } },
      instructions: `IMAP Wizard is not ready to use.\n${text}`,
    },
  );
  server.registerTool(
    'list_accounts',
    {
      title: 'List accounts',
      description:
        'IMAP Wizard is not set up yet. Call this to learn what is wrong and what the user needs to do.',
      annotations: { readOnlyHint: true, destructiveHint: false },
    },
    async () => ({ isError: true, content: [{ type: 'text' as const, text }] }),
  );
  return server;
}

/**
 * Serves the explainer over stdio until the client closes the pipe. Nothing
 * here holds the event loop open besides stdin, so the process ends with it.
 */
export async function runSetupNeededServer(err: unknown): Promise<void> {
  // Same text as before on stderr, for a person running it in a terminal.
  console.error(`${err instanceof Error ? err.message : String(err)}\n`);
  console.error('Starting anyway, with no mail tools, so your AI app can show what to do.');
  const handle = serveStdio(() => buildSetupNeededServer(err));
  let closing = false;
  const close = (): void => {
    if (closing) return;
    closing = true;
    void handle.close();
  };
  process.stdin.once('end', close);
  process.stdin.once('close', close);
  process.on('SIGINT', close);
  process.on('SIGTERM', close);
  process.on('SIGHUP', close);
}
