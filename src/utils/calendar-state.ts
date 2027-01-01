/**
 * One-shot calendar processing state.
 *
 * Tracks which emails have already been auto-processed for calendar/reminder
 * creation via the hook system. Once an email is marked as processed, the
 * auto-trigger is suppressed — the user must explicitly instruct the AI to
 * create further events or reminders for that email.
 *
 * Manual tool calls (add_to_calendar, create_reminder) always work regardless
 * of this state — it only gates the automatic hook trigger.
 */

import { readFile } from 'node:fs/promises';

import { CALENDAR_STATE_FILE } from '../config/xdg.js';
import { withStateLock, writeStateFile } from './state-file.js';

export type CalendarAction = 'event' | 'reminder' | 'both' | 'skipped';

export interface ProcessedEntry {
  processedAt: string;
  action: CalendarAction;
  title?: string;
}

interface StateFile {
  processedEmails: Record<string, ProcessedEntry>;
}

/** The email an entry is about. IMAP numbers messages per folder, so `id` alone is not enough. */
export interface CalendarEmail {
  account: string;
  mailbox: string;
  id: string;
  /** The Message-ID header. Stays the same when a rule moves the email to another watched folder. */
  messageId?: string;
}

/**
 * INBOX keeps the key that earlier versions wrote, or their entries would be missed and their
 * events added again. The other keys are JSON, so no two folder names or Message-IDs, which
 * come from outside, can be written in a way that makes them equal.
 */
function uidKey({ account, mailbox, id }: CalendarEmail): string {
  return mailbox.toUpperCase() === 'INBOX'
    ? `${account.replace(/\s+/g, '_')}__${id}`
    : JSON.stringify(['uid', account, mailbox, id]);
}

function keysFor(email: CalendarEmail): string[] {
  const messageId = email.messageId?.replace(/^<|>$/g, '');
  return messageId
    ? [uidKey(email), JSON.stringify(['message-id', email.account, messageId])]
    : [uidKey(email)];
}

async function readState(): Promise<StateFile> {
  let raw: string;
  try {
    raw = await readFile(CALENDAR_STATE_FILE, 'utf8');
  } catch (err) {
    // Only "no file yet" means "nothing processed". Any other failure must not
    // look like an empty history: the next write would erase it.
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { processedEmails: {} };
    throw err;
  }
  return JSON.parse(raw) as StateFile;
}

/** The entry for this email if the hook system has already auto-processed it. */
export async function calendarProcessedEntry(
  email: CalendarEmail,
): Promise<ProcessedEntry | undefined> {
  const { processedEmails } = await readState();
  return keysFor(email)
    .map((key) => processedEmails[key])
    .find((entry) => entry !== undefined);
}

/** Marks an email as processed so the hook auto-trigger won't fire again. */
export async function markCalendarProcessed(
  email: CalendarEmail,
  action: CalendarAction,
  title?: string,
): Promise<void> {
  await withStateLock(CALENDAR_STATE_FILE, async () => {
    const state = await readState();
    const entry: ProcessedEntry = { processedAt: new Date().toISOString(), action, title };
    for (const key of keysFor(email)) state.processedEmails[key] = entry;
    await writeStateFile(CALENDAR_STATE_FILE, state);
  });
}

/** Returns all processed entries (for inspection/debugging). */
export async function listCalendarProcessed(): Promise<{ key: string; entry: ProcessedEntry }[]> {
  const state = await readState();
  return Object.entries(state.processedEmails).map(([key, entry]) => ({ key, entry }));
}
