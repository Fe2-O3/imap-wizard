/**
 * MCP tool: get_thread
 *
 * Reconstructs an email conversation thread using References / In-Reply-To
 * header chains. Returns messages in chronological order (or newest-first).
 */

import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';

import { delimitUntrusted, UNTRUSTED_STRUCTURED } from '../safety/untrusted-content.js';
import type ImapService from '../services/imap.service.js';
import { formatBulk } from '../utils/bulk-headers.js';
import { incompleteBodyNotice } from '../utils/offline-notice.js';
import { applyBodyFormat, DEFAULT_BATCH_BODY_CHARS } from './body-format.js';
import toEmailDetail from './email-detail.js';
import { threadOutputSchema } from './schemas.js';

const PARTIAL_THREAD_NOTICE =
  'The thread may be incomplete because the search reached its message or Message-ID limit.';

// ---------------------------------------------------------------------------

/**
 * The Message-ID header to build the thread from. An email id is looked up
 * first. A message_id made only of digits is an email id put in the wrong
 * field: a header search for "7" matches every Message-ID that contains a 7,
 * which used to return a "thread" of unrelated mail.
 */
export async function resolveThreadMessageId(
  imapService: Pick<ImapService, 'getEmail'>,
  account: string,
  mailbox: string,
  emailId: string | undefined,
  messageId: string | undefined,
): Promise<string> {
  const header = messageId?.trim();
  const id = emailId?.trim() || (header && /^\d+$/.test(header) ? header : undefined);
  if (id) {
    const email = await imapService.getEmail(account, id, mailbox);
    if (!email.messageId) {
      throw new Error(`Email ${id} has no Message-ID header, so its thread cannot be traced`);
    }
    return email.messageId;
  }
  if (!header) {
    throw new Error('Give emailId (from list_emails) or message_id (the Message-ID header)');
  }
  return header;
}

export default function registerThreadTools(server: McpServer, imapService: ImapService): void {
  server.registerTool(
    'get_thread',
    {
      title: 'Get thread',
      description:
        'Reconstruct a full email conversation thread by following References and In-Reply-To headers. ' +
        'Returns all related messages. Does NOT mark emails as seen. ' +
        'Bodies come as plain text (HTML converted). Use format="stripped" to also remove quoted replies, or format="full" for the originals. ' +
        `Each body is cut at ${DEFAULT_BATCH_BODY_CHARS} characters unless you set maxLength; use get_email to read the rest of one. ` +
        'Use newestFirst=true to show the most recent message in full and older messages as header-only summaries. ' +
        'Pass emailId (the ID from list_emails or search_emails) for any message of the thread; message_id (the Message-ID header) works too. ' +
        'Each message carries a Bulk line when it is list or machine-generated mail.',
      inputSchema: z.object({
        account: z
          .string()
          .describe('Account name from list_accounts. Omit to use the default or only account.'),
        emailId: z
          .string()
          .optional()
          .describe('Email ID of any message in the thread, from list_emails or search_emails'),
        message_id: z
          .string()
          .optional()
          .describe(
            'Message-ID header value (from get_email), instead of emailId. Give one of the two.',
          ),
        mailbox: z.string().default('INBOX').describe('Mailbox to search (default: INBOX)'),
        format: z
          .enum(['full', 'text', 'stripped'])
          .default('text')
          .describe(
            'Body format: text=plain text, HTML converted (default), stripped=plain text without quoted replies or signatures, full=the original (raw HTML when there is no plain-text part)',
          ),
        maxLength: z.coerce
          .number()
          .int()
          .min(100)
          .optional()
          .describe(
            `Return at most this many characters of each message body (default ${DEFAULT_BATCH_BODY_CHARS}). A hint shows how many characters remain.`,
          ),
        newestFirst: z
          .boolean()
          .default(false)
          .describe(
            'When true, shows the newest message in full and older messages as header-only summaries. ' +
              'Ideal for AI triage of long threads where only the latest reply matters.',
          ),
      }),
      outputSchema: threadOutputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false },
    },
    async ({ account, emailId, message_id: given, mailbox, format, maxLength, newestFirst }) => {
      try {
        const messageId = await resolveThreadMessageId(
          imapService,
          account,
          mailbox,
          emailId,
          given,
        );
        const thread = await imapService.getThread(account, messageId, mailbox);

        if (thread.messageCount === 0) {
          return {
            content: [
              {
                type: 'text' as const,
                text: `No thread found for Message-ID: ${messageId}${thread.truncated ? `\n${PARTIAL_THREAD_NOTICE}` : ''}`,
              },
            ],
            structuredContent: {
              account,
              mailbox,
              threadId: thread.threadId,
              messageCount: 0,
              ...(thread.truncated ? { possiblyIncomplete: true } : {}),
              participants: [],
              messages: [],
              ...UNTRUSTED_STRUCTURED,
            },
          };
        }

        const ordered = newestFirst ? [...thread.messages].reverse() : thread.messages;
        const total = thread.messageCount;

        const parts: string[] = [
          `🧵 Thread: ${total} message${total === 1 ? '' : 's'}`,
          ...(thread.truncated ? [PARTIAL_THREAD_NOTICE] : []),
          delimitUntrusted(
            `Thread-ID: ${thread.threadId}\nParticipants: ${thread.participants.map((p) => (p.name ? `${p.name} <${p.address}>` : p.address)).join(', ')}`,
          ),
          '',
        ];

        const details: ReturnType<typeof toEmailDetail>[] = [];

        ordered.forEach((email, idx) => {
          let label: string;
          if (newestFirst) {
            label = idx === 0 ? 'Latest message' : `Message ${total - idx} of ${total} (older)`;
          } else {
            label = `Message ${idx + 1} of ${total}`;
          }

          const from = email.from.name
            ? `${email.from.name} <${email.from.address}>`
            : email.from.address;

          parts.push(`--- ${label} ---`);
          const messageLines: string[] = [];
          messageLines.push(`From: ${from}`);
          messageLines.push(`To: ${email.to.map((a) => a.address).join(', ')}`);
          messageLines.push(`Date: ${email.date}`);
          messageLines.push(`Subject: ${email.subject}`);
          const bulkLine = formatBulk(email.bulk);
          if (bulkLine) {
            messageLines.push(`Bulk: ${bulkLine}`);
          }

          if (email.attachments.length > 0) {
            messageLines.push(`📎 ${email.attachments.map((a) => a.filename).join(', ')}`);
          }

          // In newestFirst mode, only render body for the newest (first) message
          if (newestFirst && idx > 0) {
            messageLines.push('(body omitted — use get_email to read this message)');
            details.push(toEmailDetail(email, email.id));
          } else {
            const body = applyBodyFormat(email.bodyText, email.bodyHtml, format, {
              maxLength: maxLength ?? DEFAULT_BATCH_BODY_CHARS,
              continueHint: (next) =>
                `call get_email with emailId="${email.id}" and offset=${next} to read on`,
            });
            messageLines.push('', body);
            details.push(toEmailDetail(email, email.id, body));
          }

          const incomplete = incompleteBodyNotice(email);
          if (incomplete) parts.push(incomplete);
          parts.push(delimitUntrusted(messageLines.join('\n')));
          parts.push('');
        });

        return {
          content: [{ type: 'text' as const, text: parts.join('\n') }],
          structuredContent: {
            account,
            mailbox,
            threadId: thread.threadId,
            messageCount: thread.messageCount,
            ...(thread.truncated ? { possiblyIncomplete: true } : {}),
            participants: thread.participants,
            messages: details,
            ...UNTRUSTED_STRUCTURED,
          },
        };
      } catch (err) {
        return {
          isError: true,
          content: [
            {
              type: 'text' as const,
              text: `Failed to get thread: ${err instanceof Error ? err.message : String(err)}`,
            },
          ],
        };
      }
    },
  );
}
