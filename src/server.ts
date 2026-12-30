/**
 * MCP Server factory.
 *
 * Creates and configures the McpServer instance (MCP TypeScript SDK v2,
 * spec revision 2026-07-28). Tools, resources and prompts are registered
 * by the caller (see `buildServer` in `main.ts`) so the same factory serves
 * both stdio and Streamable HTTP transports.
 */

import { createRequire } from 'node:module';

import { McpServer } from '@modelcontextprotocol/server';

const esmRequire = createRequire(import.meta.url);
const pkg = esmRequire('../package.json') as { version: string };

export const PKG_NAME = 'email-mcp';
export const PKG_VERSION = pkg.version;

const INSTRUCTIONS = `IMAP Wizard — an email MCP server exposing IMAP + SMTP over the Model Context Protocol.
Start by calling \`list_accounts\` to discover configured accounts, then use
\`list_emails\`/\`search_emails\` to browse and \`get_email\` to read. Reading is
non-destructive by default (IMAP BODY.PEEK). Write tools (send, drafts, labels,
folders, scheduling) are hidden when the server runs in read-only mode.`;

/**
 * Added when the config chose no tools and the starting groups are in use, so
 * an assistant asked to send or delete can say why it cannot and how to change it.
 */
export const STARTING_TOOLS_NOTE = `Only the starting tools are on: reading and searching, saving drafts, tidying up (mark, move, label) and calendar.
Sending, deleting, filter rules, reports, templates and alerts are off. If the user wants one of them, tell them to run
\`npx -y imap-wizard tools\` in a terminal, tick what they want, and restart this app. Do not try to work around a tool that is off.`;

export default function createServer(extraInstructions?: string): McpServer {
  return new McpServer(
    {
      name: PKG_NAME,
      version: PKG_VERSION,
    },
    {
      // Note: the `logging` capability is deprecated as of spec 2026-07-28
      // (SEP-2577); this server logs to stderr instead (see `logging.ts`).
      capabilities: {
        tools: { listChanged: true },
        prompts: { listChanged: true },
        resources: { subscribe: true, listChanged: true },
      },
      instructions: extraInstructions ? `${INSTRUCTIONS}\n${extraInstructions}` : INSTRUCTIONS,
    },
  );
}
