/**
 * The owner's approval step (`settings.require_approval`, off by default).
 *
 * With it on, sending mail, deleting for good and creating a forwarding rule wait until a
 * person says yes in a form their app shows them (MCP elicitation). The model never sees the
 * form and cannot answer it, so an app set to "always allow" these tools still stops here.
 *
 * What is approved is what happens. The first call builds the action, keeps a fingerprint of it
 * and asks. When the answer comes back the action is built again: only the same fingerprint
 * goes ahead, and anything that changed is asked again. An approval works once.
 *
 * Every other outcome means the action does not happen: no form support in the app, a "no",
 * no answer, or an answer that does not match what was asked.
 */

import { createHash, randomUUID } from 'node:crypto';

import type {
  CallToolResult,
  ClientCapabilities,
  InputRequiredResult,
  McpServer,
  ServerContext,
} from '@modelcontextprotocol/server';
import {
  CLIENT_CAPABILITIES_META_KEY,
  inputRequired,
  inputResponse,
} from '@modelcontextprotocol/server';

import { stripHtml } from '../utils/html.js';
import { sanitizeInline } from '../utils/sanitize-text.js';
import audit from './audit.js';

/** A composed message, as handed to nodemailer. */
export type ComposedMail = Record<string, unknown>;

/** Called with the finished message right before it goes out. Throws to stop the send. */
export type ApproveMail = (mail: ComposedMail) => Promise<void>;

/** Why an action was not approved. */
export type RefusalReason = 'unsupported' | 'declined' | 'unanswered' | 'too-long';

/** The form has to be shown first. Carries the result that asks for it. */
export class ApprovalPending extends Error {
  constructor(readonly result: InputRequiredResult) {
    super('Waiting for approval');
    this.name = 'ApprovalPending';
  }
}

/** The action is off. Carries the message, when there is one, so it can be kept as a draft. */
export class ApprovalRefused extends Error {
  constructor(
    readonly reason: RefusalReason,
    readonly mail?: ComposedMail,
  ) {
    super(REFUSAL_TEXT[reason]);
    this.name = 'ApprovalRefused';
  }
}

const REFUSAL_TEXT: Record<RefusalReason, string> = {
  unsupported:
    'The owner has to approve this action, and this app cannot show the approval form (MCP elicitation).',
  declined: 'The approval form was declined, by the owner or by an app that could not show it.',
  unanswered: 'The approval form was closed or timed out without an answer.',
  'too-long':
    'The owner has to approve this action, and its recipients and files are too many to show in the approval form.',
};

/** The key of the one question in a request, and of its one field. */
const QUESTION = 'approval';
const FIELD = 'answer';
/** The safe answer is first, because some apps preselect the first choice. */
const NO = 'No';
const YES = 'Yes';

/** Claude shows about 4,000 characters of a form's message and may cut the rest. */
const MAX_MESSAGE = 3_800;
/** Recipients, subject and files must fit here in full, or the form is not shown. */
const MAX_DETAILS = 2_400;
const MAX_SUBJECT = 1_000;

/** Longer than any app is known to wait for an answer. */
const PENDING_TTL_MS = 15 * 60_000;
const MAX_PENDING = 100;

interface Question {
  tool: string;
  account: string;
  /** What is approved. Any difference here means asking again. */
  subject: unknown;
  /** The form's text, or undefined when it would not fit. */
  message: string | undefined;
  /** One short line shown beside the answer, where no app hides it. */
  summary?: string;
}

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

interface MailFile {
  filename?: unknown;
  content?: unknown;
  contentType?: unknown;
  cid?: unknown;
}

const filesOf = (mail: ComposedMail): MailFile[] =>
  Array.isArray(mail.attachments) ? (mail.attachments as MailFile[]) : [];

/** Everything the recipients would get. The Message-ID is left out: it is new on every build. */
function mailFingerprint(mail: ComposedMail): unknown {
  const { messageId: _new, attachments: _files, ...rest } = mail;
  return {
    ...rest,
    attachments: filesOf(mail).map((f) => ({
      filename: f.filename,
      contentType: f.contentType,
      cid: f.cid,
      content: sha256(String(f.content ?? '')),
    })),
  };
}

const oneLine = (value: unknown, max = Number.POSITIVE_INFINITY): string =>
  sanitizeInline(String(value ?? ''), max).trim();

/** The start and end of a long text, with a plain note of how much is not shown. */
function excerpt(text: string, room: number): string {
  if (text.length <= room) return text;
  const tail = Math.floor(room / 4);
  const head = room - tail;
  return `${text.slice(0, head)} [... ${text.length - room} characters NOT SHOWN ...] ${text.slice(-tail)}`;
}

/** The HTML part is what most recipients see, so it is what is shown, as text. */
function shownText(mail: ComposedMail): { body: string; isHtml: boolean } {
  const isHtml = typeof mail.html === 'string';
  return { isHtml, body: isHtml ? stripHtml(mail.html as string) : String(mail.text ?? '') };
}

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

/** What to expect in the form, so a person can tell when their app cuts it short. */
function summarizeMail(mail: ComposedMail): string {
  const people = [mail.to, mail.cc, mail.bcc]
    .flatMap((list) => String(list ?? '').split(','))
    .filter((entry) => entry.includes('@')).length;
  const counts = [
    plural(people, 'recipient'),
    plural(filesOf(mail).length, 'file'),
    plural(shownText(mail).body.length, 'character'),
  ].join(', ');
  return `${counts}. If you cannot see them all, pick No.`;
}

/** The form's text for a message, or undefined when who and what it carries does not fit. */
function describeMail(lead: string, account: string, mail: ComposedMail): string | undefined {
  const subject = oneLine(mail.subject);
  const files = filesOf(mail).map(
    (f) =>
      `${oneLine(f.filename) || '(unnamed)'} (${Buffer.byteLength(String(f.content ?? ''), 'base64')} bytes)`,
  );
  // Claude Code shows only the first three lines of a form. Each of these is one line, so a
  // normal email shows who it goes to, its files and subject, and the start of the text.
  const details = [
    [
      `${lead} To: ${oneLine(mail.to) || '(none)'}.`,
      ...(mail.cc ? [`Cc: ${oneLine(mail.cc)}.`] : []),
      ...(mail.bcc ? [`Bcc: ${oneLine(mail.bcc)}.`] : []),
      `Account: ${oneLine(account)}.`,
    ].join(' '),
    `Attachments: ${files.length > 0 ? files.join(', ') : 'none'}. Subject: ${subject}`,
  ].join('\n');
  if (details.length > MAX_DETAILS || subject.length > MAX_SUBJECT) return undefined;

  const { body, isHtml } = shownText(mail);
  // The text comes last: it may be written to look like the lines above it.
  const label = `Text${isHtml ? ' (from HTML)' : ''}, ${body.length} characters: `;
  const clean = body
    .split('\n')
    .map((l) => sanitizeInline(l, Number.POSITIVE_INFINITY))
    .join('\n');
  return `${details}\n${label}${excerpt(clean, MAX_MESSAGE - details.length - label.length - 60)}`;
}

/** Keeps a message that was not sent. Returns the folder it went to. */
export type KeepDraft = (
  account: string,
  mail: ComposedMail,
) => Promise<{ id?: number; mailbox: string; created?: true }>;

interface GateOptions {
  enabled: boolean;
  server?: McpServer;
  keepDraft?: KeepDraft;
}

export default class ApprovalGate {
  /** Fingerprints that were asked about and not answered yet, by one-time id. */
  private readonly pending = new Map<string, { fingerprint: string; expires: number }>();

  constructor(private readonly options: GateOptions) {}

  /** A gate that lets everything through: the default. */
  static off(): ApprovalGate {
    return new ApprovalGate({ enabled: false });
  }

  get enabled(): boolean {
    return this.options.enabled;
  }

  /**
   * Returns once the owner has approved exactly this action. Throws `ApprovalPending` when the
   * form still has to be shown, and `ApprovalRefused` when the action must not happen.
   */
  async require(ctx: ServerContext, question: Question): Promise<void> {
    if (!this.enabled) return;
    const refuse = async (reason: RefusalReason): Promise<never> => {
      const refusal = new ApprovalRefused(reason);
      await audit.log(question.tool, question.account, {}, 'error', refusal.message);
      throw refusal;
    };
    if (!this.canAsk(ctx)) return refuse('unsupported');
    if (question.message === undefined) return refuse('too-long');

    const fingerprint = sha256(JSON.stringify([question.tool, question.account, question.subject]));
    const answer = inputResponse(ctx.mcpReq.inputResponses, QUESTION);
    if (answer.kind === 'elicit') {
      const asked = this.take(ctx.mcpReq.requestState());
      if (answer.action === 'cancel') return refuse('unanswered');
      // Only a deliberate "Yes" counts. An app that accepts a form by itself sends no answer.
      if (answer.action !== 'accept' || answer.content?.[FIELD] !== YES) {
        return refuse('declined');
      }
      if (asked === fingerprint) return;
      // Something changed since the form was shown, or it expired: ask about what it is now.
    }

    throw new ApprovalPending(
      inputRequired({
        inputRequests: {
          [QUESTION]: inputRequired.elicit({
            message: question.message,
            requestedSchema: {
              type: 'object',
              properties: {
                [FIELD]: {
                  type: 'string',
                  title: 'Go ahead?',
                  ...(question.summary ? { description: question.summary } : {}),
                  enum: [NO, YES],
                },
              },
              required: [FIELD],
            },
          }),
        },
        requestState: this.remember(fingerprint),
      }),
    );
  }

  /** The hook a send method calls with the finished message, or undefined when the step is off. */
  forMail(
    ctx: ServerContext,
    tool: string,
    account: string,
    lead = 'Send this email?',
    /** Anything else that is part of the action, such as the time to send at. */
    extra?: unknown,
  ): ApproveMail | undefined {
    if (!this.enabled) return undefined;
    return async (mail) => {
      try {
        await this.require(ctx, {
          tool,
          account,
          subject: { mail: mailFingerprint(mail), extra },
          message: describeMail(lead, account, mail),
          summary: summarizeMail(mail),
        });
      } catch (err) {
        if (err instanceof ApprovalRefused) throw new ApprovalRefused(err.reason, mail);
        throw err;
      }
    };
  }

  /**
   * The tool result for an action the gate stopped, or undefined when `err` is something else.
   * An email that nobody said no to is kept as a draft, unless `existing` says where it already is.
   */
  async resultFor(
    err: unknown,
    account: string,
    existing?: string,
  ): Promise<CallToolResult | InputRequiredResult | undefined> {
    if (err instanceof ApprovalPending) return err.result;
    if (!(err instanceof ApprovalRefused)) return undefined;
    const lines = [`Not done. ${err.message}`];
    if (existing) lines.push(existing);
    else if (err.mail && err.reason !== 'declined') lines.push(await this.keep(account, err.mail));
    else lines.push('Nothing was changed.');
    lines.push('Tell the owner. Do not try again or look for another way unless they ask.');
    return { isError: true, content: [{ type: 'text', text: lines.join('\n') }] };
  }

  private async keep(account: string, mail: ComposedMail): Promise<string> {
    try {
      if (!this.options.keepDraft) throw new Error('drafts are not available');
      const { id, mailbox, created } = await this.options.keepDraft(account, mail);
      return `The email was not sent. It is saved as a draft in "${mailbox}"${id === undefined ? '' : ` (ID: ${id})`}, and the owner can send it from their mail app.${created ? ` The account had no Drafts folder, so "${mailbox}" was created.` : ''}`;
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err);
      return `The email was not sent, and it could not be saved as a draft (${why}).`;
    }
  }

  /**
   * Whether the app says it can show a form. An empty `elicitation` object means forms.
   * A 2026-era call declares this itself; an older client did so once, in `initialize`. Over
   * HTTP an older client's call reaches a server that never saw that, so there is no way to ask.
   */
  private canAsk(ctx: ServerContext): boolean {
    const server = this.options.server?.server;
    const envelope = ctx.mcpReq.envelope as Record<string, unknown> | undefined;
    const perCall = (server?.getNegotiatedProtocolVersion() ?? '') >= '2026-07-28';
    const declared = (
      perCall ? envelope?.[CLIENT_CAPABILITIES_META_KEY] : server?.getClientCapabilities()
    ) as ClientCapabilities | undefined;
    const elicitation = declared?.elicitation;
    if (!elicitation) return false;
    return elicitation.form !== undefined || elicitation.url === undefined;
  }

  private remember(fingerprint: string): string {
    const now = Date.now();
    for (const [id, entry] of this.pending) {
      if (entry.expires <= now || this.pending.size >= MAX_PENDING) this.pending.delete(id);
    }
    const id = randomUUID();
    this.pending.set(id, { fingerprint, expires: now + PENDING_TTL_MS });
    return id;
  }

  /** The fingerprint asked about under this id. Used up by reading it. */
  private take(state: unknown): string | undefined {
    if (typeof state !== 'string') return undefined;
    const entry = this.pending.get(state);
    this.pending.delete(state);
    return entry && entry.expires > Date.now() ? entry.fingerprint : undefined;
  }
}
