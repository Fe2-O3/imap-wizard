/**
 * MCP tools: list_emails, get_email, get_emails, get_email_status, search_emails
 */

import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { delimitUntrusted, UNTRUSTED_STRUCTURED } from '../safety/untrusted-content.js';
import type ImapService from '../services/imap.service.js';
import type { Email, EmailMeta } from '../types/index.js';
import { formatBulk } from '../utils/bulk-headers.js';
import offlineNotice, { incompleteBodyNotice } from '../utils/offline-notice.js';
import {
  applyBodyFormat,
  type BodyFormat,
  DEFAULT_BATCH_BODY_CHARS,
  DEFAULT_BODY_CHARS,
} from './body-format.js';
import toEmailDetail from './email-detail.js';
import {
  emailBatchOutputSchema,
  emailGetOutputSchema,
  emailListOutputSchema,
  emailStatusOutputSchema,
} from './schemas.js';

// ---------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
}

function formatEmailMeta(email: EmailMeta): string {
  const flags = [
    email.seen ? '' : '🔵',
    email.flagged ? '⭐' : '',
    email.answered ? '↩️' : '',
    email.hasAttachments ? '📎' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const from = email.from.name ? `${email.from.name} <${email.from.address}>` : email.from.address;
  const labelStr = email.labels.length > 0 ? `\n  🏷️ ${email.labels.join(', ')}` : '';
  const bulk = formatBulk(email.bulk);
  const bulkStr = bulk ? `\n  ${bulk}` : '';

  const previewStr = email.preview ? `\n  ${email.preview}` : '';

  return `[${email.id}] ${flags} ${email.subject}\n  From: ${from} | ${email.date}${labelStr}${bulkStr}${previewStr}`;
}

/** Renders the current read/flag/label state as a concise status line. */
function formatEmailStatus(email: Pick<Email, 'seen' | 'flagged' | 'answered' | 'labels'>): string {
  const parts: string[] = [email.seen ? '✓ Read' : '🔵 Unread'];
  if (email.flagged) parts.push('⭐ Flagged');
  if (email.answered) parts.push('↩️ Replied');
  const labelStr = email.labels.length > 0 ? ` · 🏷️ ${email.labels.join(', ')}` : '';
  return `${parts.join(' · ')}${labelStr}`;
}

// ---------------------------------------------------------------------------

// Kept here for callers that import it from this module.
export { applyBodyFormat };

export default function registerEmailsTools(
  server: McpServer,
  imapService: ImapService,
  readOnly = false,
): void {
  // ---------------------------------------------------------------------------
  // list_emails
  // ---------------------------------------------------------------------------
  server.registerTool(
    'list_emails',
    {
      title: 'List emails',
      description:
        'List emails in a mailbox with optional filters. Returns paginated results with metadata ' +
        '(read/unread 🔵, flagged ⭐, replied ↩️, attachments 📎, labels 🏷️). ' +
        'List or machine-generated mail is marked 📰 newsletter / 🤖 automated from its RFC headers, with the unsubscribe URI when the sender offers one — personal mail carries no marker. ' +
        'Use get_email to fetch full body content. ' +
        'ProtonMail note: labels are represented as IMAP folders — use list_labels to discover them, ' +
        'then list_emails with mailbox="Labels/X" to find labeled emails.',
      inputSchema: z.object({
        account: z
          .string()
          .describe('Account name from list_accounts. Omit to use the default or only account.'),
        mailbox: z.string().default('INBOX').describe('Mailbox path (default: INBOX)'),
        page: z.coerce.number().int().min(1).default(1).describe('Page number'),
        pageSize: z.coerce.number().int().min(1).max(100).default(20).describe('Results per page'),
        sort: z
          .enum(['date', 'uid'])
          .default('date')
          .describe('Order newest-first by date (spans pages) or by UID'),
        since: z.string().optional().describe('Show emails after this date (ISO 8601)'),
        before: z.string().optional().describe('Show emails before this date (ISO 8601)'),
        from: z.string().optional().describe('Filter by sender address or name'),
        subject: z.string().optional().describe('Filter by subject keyword'),
        seen: z.boolean().optional().describe('Filter: true=read only, false=unread only'),
        flagged: z.boolean().optional().describe('Filter: true=flagged only, false=unflagged only'),
        has_attachment: z
          .boolean()
          .optional()
          .describe('Filter: true=has attachments, false=no attachments'),
        answered: z.boolean().optional().describe('Filter: true=replied, false=not yet replied'),
        preview: z
          .boolean()
          .default(false)
          .describe('Add a ~200 character body preview per message (off by default; costs tokens)'),
      }),
      outputSchema: emailListOutputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false },
    },
    async (params) => {
      try {
        const result = await imapService.listEmails(params.account, {
          mailbox: params.mailbox,
          page: params.page,
          pageSize: params.pageSize,
          since: params.since,
          before: params.before,
          from: params.from,
          subject: params.subject,
          seen: params.seen,
          flagged: params.flagged,
          hasAttachment: params.has_attachment,
          answered: params.answered,
          sort: params.sort,
          preview: params.preview,
        });

        if (result.items.length === 0) {
          return {
            content: [{ type: 'text' as const, text: 'No emails found matching the criteria.' }],
            structuredContent: {
              account: params.account,
              mailbox: params.mailbox,
              total: 0,
              page: params.page,
              pageSize: params.pageSize,
              hasMore: false,
              count: 0,
              emails: [],
              ...UNTRUSTED_STRUCTURED,
            },
          };
        }

        const header =
          `📬 [${params.mailbox}] ${result.total} emails ` +
          `(page ${result.page}/${Math.ceil(result.total / result.pageSize)})` +
          `${result.hasMore ? ' — more pages available' : ''}\n`;
        const emails = delimitUntrusted(result.items.map(formatEmailMeta).join('\n\n'));

        return {
          content: [{ type: 'text' as const, text: `${header}\n${emails}` }],
          structuredContent: {
            account: params.account,
            mailbox: params.mailbox,
            total: result.total,
            page: result.page,
            pageSize: result.pageSize,
            hasMore: result.hasMore,
            count: result.items.length,
            emails: result.items,
            ...UNTRUSTED_STRUCTURED,
          },
        };
      } catch (err) {
        return {
          isError: true,
          content: [
            {
              type: 'text' as const,
              text: `Failed to list emails: ${err instanceof Error ? err.message : String(err)}`,
            },
          ],
        };
      }
    },
  );

  // ---------------------------------------------------------------------------
  // get_email
  // ---------------------------------------------------------------------------
  server.registerTool(
    'get_email',
    {
      title: 'Get email',
      description:
        'Get the content of a specific email by ID. ' +
        'Does NOT mark the email as seen (uses IMAP BODY.PEEK — non-destructive). ' +
        'The body comes as plain text (HTML converted, links kept). Use format="stripped" to also remove quoted replies and signatures, ' +
        'or format="full" for the original, which is raw HTML when the email has no plain-text part. ' +
        `A long body is cut at ${DEFAULT_BODY_CHARS} characters unless you set maxLength; the cut says how much is left, and offset reads on from there. ` +
        'Set markRead=true only when you want to explicitly mark the email as read. ' +
        'A Bulk: line appears for list or machine-generated mail (📰 newsletter / 🤖 automated), ' +
        'derived from RFC headers, with the unsubscribe URI when the sender offers one.',
      inputSchema: z.object({
        account: z
          .string()
          .describe('Account name from list_accounts. Omit to use the default or only account.'),
        emailId: z.string().describe('Email ID from list_emails or search_emails'),
        mailbox: z.string().default('INBOX').describe('Mailbox path (default: INBOX)'),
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
            `Return at most this many characters of the body (default ${DEFAULT_BODY_CHARS}). A hint shows how many characters remain.`,
          ),
        offset: z.coerce
          .number()
          .int()
          .min(0)
          .optional()
          .describe(
            'Skip this many characters of the body. Use the value from the hint of a cut body to read on.',
          ),
        markRead: z
          .boolean()
          .default(false)
          .describe(
            'Explicitly mark the email as read after fetching (default: false — reading is non-destructive by default)',
          ),
      }),
      outputSchema: emailGetOutputSchema,
      // markRead=true sets \Seen, so on a writable server this is not a pure read.
      // read_only refuses markRead, and the hint says read-only there.
      annotations: { readOnlyHint: readOnly, destructiveHint: false, idempotentHint: true },
    },
    async ({ account, emailId, mailbox, format, maxLength, offset, markRead }) => {
      try {
        // markRead is a write even though get_email is otherwise a read. On a read-only
        // server it is refused up front, from the flag this server was built with: the
        // config is not re-read, so a failed re-read can never let the write through.
        if (markRead && readOnly) {
          throw new Error('markRead is not allowed in read-only mode');
        }
        const email = await imapService.getEmail(account, emailId, mailbox);

        const notice = [offlineNotice(email), incompleteBodyNotice(email)]
          .filter(Boolean)
          .join('\n');
        const parts: string[] = [
          `📧 ${email.subject}`,
          `Status: ${formatEmailStatus(email)}`,
          `From:   ${email.from.name ? `${email.from.name} <${email.from.address}>` : email.from.address}`,
          `To:     ${email.to.map((a) => (a.name ? `${a.name} <${a.address}>` : a.address)).join(', ')}`,
        ];

        if (email.cc?.length) {
          parts.push(`CC:     ${email.cc.map((a) => a.address).join(', ')}`);
        }

        parts.push(`Date:   ${email.date}`);
        // Labelled in full because this output also carries the UID used as
        // `emailId`; "ID" alone leaves the caller guessing which identifier
        // get_thread's `message_id` wants.
        parts.push(`Message-ID: ${email.messageId}`);

        const bulk = formatBulk(email.bulk);
        if (bulk) {
          parts.push(`Bulk:   ${bulk}`);
        }

        if (email.inReplyTo) {
          parts.push(`Reply:  ${email.inReplyTo}`);
        }

        if (email.attachments.length > 0) {
          parts.push(
            `📎 Attachments: ${email.attachments.map((a) => `${a.filename} (${a.mimeType}, ${formatSize(a.size)})`).join(', ')}`,
          );
        }

        const body = applyBodyFormat(email.bodyText, email.bodyHtml, format as BodyFormat, {
          maxLength: maxLength ?? DEFAULT_BODY_CHARS,
          offset,
          continueHint: (next) => `call get_email again with offset=${next} to read on`,
        });
        parts.push('', '--- Body ---', '', body);

        if (markRead) {
          await imapService.setFlags(account, emailId, mailbox, 'read');
        }

        // Our own offline notice stays outside the markers; everything from the message is inside.
        return {
          content: [
            {
              type: 'text' as const,
              text: `${notice ? `${notice}\n\n` : ''}${delimitUntrusted(parts.join('\n'))}`,
            },
          ],
          structuredContent: {
            account,
            mailbox,
            ...toEmailDetail(email, emailId, body),
            ...UNTRUSTED_STRUCTURED,
          },
        };
      } catch (err) {
        return {
          isError: true,
          content: [
            {
              type: 'text' as const,
              text: `Failed to get email: ${err instanceof Error ? err.message : String(err)}`,
            },
          ],
        };
      }
    },
  );

  // ---------------------------------------------------------------------------
  // get_emails  (batch content fetch)
  // ---------------------------------------------------------------------------
  server.registerTool(
    'get_emails',
    {
      title: 'Get multiple emails',
      description:
        'Fetch the full content of multiple emails in a single call (max 20). ' +
        'More efficient than calling get_email repeatedly when triaging or summarising several emails. ' +
        'Does NOT mark emails as seen. ' +
        'Defaults to format="text" (HTML stripped) for compact, AI-friendly output. ' +
        `Each body is cut at ${DEFAULT_BATCH_BODY_CHARS} characters unless you set maxLength; use get_email to read the rest of one. ` +
        'Each message carries the same 📰 newsletter / 🤖 automated marker as get_email.',
      inputSchema: z.object({
        account: z
          .string()
          .describe('Account name from list_accounts. Omit to use the default or only account.'),
        ids: z
          .array(z.string())
          .min(1)
          .max(20)
          .describe('Email IDs to fetch (max 20). Obtain IDs from list_emails or search_emails.'),
        mailbox: z.string().default('INBOX').describe('Mailbox path (default: INBOX)'),
        format: z
          .enum(['full', 'text', 'stripped'])
          .default('text')
          .describe(
            'Body format (default: text — strips HTML for efficient AI reading). Use stripped to also remove quoted replies.',
          ),
        maxLength: z.coerce
          .number()
          .int()
          .min(100)
          .optional()
          .describe(
            `Return at most this many characters of each body (default ${DEFAULT_BATCH_BODY_CHARS}).`,
          ),
      }),
      outputSchema: emailBatchOutputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false },
    },
    async ({ account, ids, mailbox, format, maxLength }) => {
      const results: string[] = [];
      const errors: string[] = [];
      const details: ReturnType<typeof toEmailDetail>[] = [];
      const failures: { id: string; error: string }[] = [];

      const settled = await Promise.allSettled(
        ids.map(async (emailId) => imapService.getEmail(account, emailId, mailbox)),
      );

      settled.forEach((outcome, i) => {
        const emailId = ids[i];
        if (outcome.status === 'fulfilled') {
          const email = outcome.value;
          const from = email.from.name
            ? `${email.from.name} <${email.from.address}>`
            : email.from.address;
          const body = applyBodyFormat(email.bodyText, email.bodyHtml, format as BodyFormat, {
            maxLength: maxLength ?? DEFAULT_BATCH_BODY_CHARS,
            continueHint: (next) =>
              `call get_email with emailId="${emailId}" and offset=${next} to read on`,
          });
          details.push(toEmailDetail(email, emailId, body));
          const attachLine =
            email.attachments.length > 0
              ? `📎 ${email.attachments.map((a) => a.filename).join(', ')}`
              : '';

          const bulkLine = formatBulk(email.bulk);

          results.push(
            [
              offlineNotice(email) ?? '',
              incompleteBodyNotice(email) ?? '',
              delimitUntrusted(
                [
                  `━━━ [${emailId}] ${email.subject}`,
                  `Status: ${formatEmailStatus(email)}`,
                  `From:   ${from}`,
                  `Date:   ${email.date}`,
                  bulkLine ? `Bulk:   ${bulkLine}` : '',
                  attachLine,
                  '',
                  body,
                ]
                  .filter((l) => l !== '')
                  .join('\n'),
              ),
            ]
              .filter((l) => l !== '')
              .join('\n'),
          );
        } else {
          const err = outcome.reason as unknown;
          const message = err instanceof Error ? err.message : String(err);
          errors.push(`[${emailId}] Error: ${message}`);
          failures.push({ id: emailId, error: message });
        }
      });

      const errSuffix = errors.length > 0 ? `, ${errors.length} error(s)` : '';
      const summary = `📬 [${mailbox}] ${results.length} email(s) fetched${errSuffix}`;

      const parts: string[] = [summary, '', ...results];
      if (errors.length > 0) {
        parts.push('', '--- Errors ---', ...errors);
      }

      return {
        content: [{ type: 'text' as const, text: parts.join('\n') }],
        structuredContent: {
          account,
          mailbox,
          count: details.length,
          emails: details,
          errors: failures,
          ...UNTRUSTED_STRUCTURED,
        },
      };
    },
  );

  // ---------------------------------------------------------------------------
  // get_email_status  (lightweight flag/label check — no body fetch)
  // ---------------------------------------------------------------------------
  server.registerTool(
    'get_email_status',
    {
      title: 'Get email status',
      description:
        'Get the current read/flag/label state of an email without fetching its body. ' +
        'Much cheaper than get_email when you only need to check whether an email is unread, ' +
        'flagged, or which labels it has. ' +
        'Also useful to confirm the result of a mark_email call. ' +
        'Does NOT mark the email as seen.',
      inputSchema: z.object({
        account: z
          .string()
          .describe('Account name from list_accounts. Omit to use the default or only account.'),
        emailId: z.string().describe('Email ID from list_emails or search_emails'),
        mailbox: z.string().default('INBOX').describe('Mailbox path (default: INBOX)'),
      }),
      outputSchema: emailStatusOutputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false },
    },
    async ({ account, emailId, mailbox }) => {
      try {
        const flags = await imapService.getEmailFlags(account, emailId, mailbox);

        const statusParts: string[] = [flags.seen ? '✓ Read' : '🔵 Unread'];
        if (flags.flagged) statusParts.push('⭐ Flagged');
        if (flags.answered) statusParts.push('↩️ Replied');

        // Subject, sender and labels come from the message and the server: fenced.
        const lines = [
          `📊 Email Status`,
          `ID:      ${emailId} | Mailbox: ${mailbox}`,
          `Date:    ${flags.date}`,
          `Status:  ${statusParts.join(' · ')}`,
          delimitUntrusted(
            [
              `Subject: ${flags.subject}`,
              `From:    ${flags.from}`,
              `Labels:  ${flags.labels.length > 0 ? flags.labels.join(', ') : '(none)'}`,
            ].join('\n'),
          ),
        ];

        return {
          content: [{ type: 'text' as const, text: lines.join('\n') }],
          structuredContent: {
            id: emailId,
            mailbox,
            subject: flags.subject,
            from: flags.from,
            date: flags.date,
            seen: flags.seen,
            flagged: flags.flagged,
            answered: flags.answered,
            labels: flags.labels,
            ...UNTRUSTED_STRUCTURED,
          },
        };
      } catch (err) {
        return {
          isError: true,
          content: [
            {
              type: 'text' as const,
              text: `Failed to get email status: ${err instanceof Error ? err.message : String(err)}`,
            },
          ],
        };
      }
    },
  );

  // ---------------------------------------------------------------------------
  // search_emails
  // ---------------------------------------------------------------------------
  server.registerTool(
    'search_emails',
    {
      title: 'Search emails',
      description:
        'Search emails by keyword across subject, sender, and body. ' +
        'Omit query (or pass an empty string) to use it as a pure filter — e.g. find all emails ' +
        'with attachments from a specific sender without a keyword. ' +
        'Supports additional filters for sender, recipient, date received (since, before), ' +
        'date sent (sent_since, sent_before), attachments, size, and reply status. ' +
        'A query or at least one filter is required; use list_emails to browse a mailbox. ' +
        'Results carry the same 📰 newsletter / 🤖 automated markers as list_emails.',
      inputSchema: z.object({
        account: z
          .string()
          .describe('Account name from list_accounts. Omit to use the default or only account.'),
        query: z
          .string()
          .optional()
          .default('')
          .describe('Search keyword (omit or leave empty to use filters only)'),
        mailbox: z.string().default('INBOX').describe('Mailbox path (default: INBOX)'),
        page: z.coerce.number().int().min(1).default(1).describe('Page number'),
        pageSize: z.coerce.number().int().min(1).max(100).default(20).describe('Results per page'),
        sort: z
          .enum(['date', 'uid'])
          .default('date')
          .describe('Order newest-first by date (spans pages) or by UID'),
        from: z.string().optional().describe('Filter by sender address or name'),
        to: z.string().optional().describe('Filter by recipient address'),
        since: z
          .string()
          .optional()
          .describe('Received on or after this date (ISO 8601, e.g. 2026-10-01)'),
        before: z.string().optional().describe('Received before this date (ISO 8601)'),
        sent_since: z
          .string()
          .optional()
          .describe("Sent on or after this date, by the email's own Date header (ISO 8601)"),
        sent_before: z
          .string()
          .optional()
          .describe("Sent before this date, by the email's own Date header (ISO 8601)"),
        has_attachment: z
          .boolean()
          .optional()
          .describe('Filter: true=has attachments, false=no attachments'),
        larger_than: z.number().optional().describe('Minimum email size in KB'),
        smaller_than: z.number().optional().describe('Maximum email size in KB'),
        answered: z.boolean().optional().describe('Filter: true=replied, false=not replied'),
        preview: z
          .boolean()
          .default(false)
          .describe('Add a ~200 character body preview per message (off by default; costs tokens)'),
      }),
      outputSchema: emailListOutputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false },
    },
    async (params) => {
      try {
        const result = await imapService.searchEmails(params.account, params.query ?? '', {
          mailbox: params.mailbox,
          page: params.page,
          pageSize: params.pageSize,
          from: params.from,
          to: params.to,
          since: params.since,
          before: params.before,
          sentSince: params.sent_since,
          sentBefore: params.sent_before,
          hasAttachment: params.has_attachment,
          largerThan: params.larger_than,
          smallerThan: params.smaller_than,
          answered: params.answered,
          sort: params.sort,
          preview: params.preview,
        });

        if (result.items.length === 0) {
          return {
            content: [
              {
                type: 'text' as const,
                text: params.query
                  ? `No emails found matching "${params.query}".`
                  : 'No emails found matching the specified filters.',
              },
            ],
            structuredContent: {
              account: params.account,
              mailbox: params.mailbox,
              total: 0,
              page: params.page,
              pageSize: params.pageSize,
              hasMore: false,
              count: 0,
              emails: [],
              ...UNTRUSTED_STRUCTURED,
            },
          };
        }

        const queryLabel = params.query ? `"${params.query}"` : 'filters';
        const header =
          `🔍 [${params.mailbox}] ${result.total} result(s) for ${queryLabel} ` +
          `(page ${result.page}/${Math.ceil(result.total / result.pageSize)})\n`;
        const emails = delimitUntrusted(result.items.map(formatEmailMeta).join('\n\n'));

        return {
          content: [{ type: 'text' as const, text: `${header}\n${emails}` }],
          structuredContent: {
            account: params.account,
            mailbox: params.mailbox,
            total: result.total,
            page: result.page,
            pageSize: result.pageSize,
            hasMore: result.hasMore,
            count: result.items.length,
            emails: result.items,
            ...UNTRUSTED_STRUCTURED,
          },
        };
      } catch (err) {
        return {
          isError: true,
          content: [
            {
              type: 'text' as const,
              text: `Failed to search emails: ${err instanceof Error ? err.message : String(err)}`,
            },
          ],
        };
      }
    },
  );
}
