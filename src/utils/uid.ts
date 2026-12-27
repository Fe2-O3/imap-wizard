/**
 * One message, one UID.
 *
 * ImapFlow takes a message id as an IMAP sequence set, so the text "1:*",
 * "1,2,3" or "*" names many messages (or, for "*", the newest one by position).
 * Every path that means one message parses its id here first, so a caller can
 * only ever name a single positive decimal UID.
 */

import type { ImapFlow } from 'imapflow';

/** UIDs are unsigned 32-bit numbers (RFC 9051 section 2.3.1.1). */
const MAX_UID = 4_294_967_295;

/**
 * Parse a single message UID. Accepts only a positive decimal number with no
 * sign, spaces, exponent, hex prefix or range syntax.
 */
export function parseUid(emailId: string): number {
  if (typeof emailId !== 'string' || !/^[1-9]\d*$/.test(emailId)) {
    throw new Error(
      `Email ID "${String(emailId)}" is not a numeric UID (one message only, no ranges). Get IDs from list_emails.`,
    );
  }
  const uid = Number(emailId);
  if (uid > MAX_UID) {
    throw new Error(`Email ID "${emailId}" is larger than any IMAP UID.`);
  }
  return uid;
}

/** Check a numeric UID (bulk ids, draft ids) the same way. */
export function assertUid(uid: number): number {
  if (!Number.isInteger(uid) || uid <= 0 || uid > MAX_UID) {
    throw new Error(`Email ID ${uid} is not a valid UID.`);
  }
  return uid;
}

/**
 * Which of `uids` exist in the mailbox the client has selected. A UID command
 * that names no message still gets a plain OK from the server, so a write that
 * must report honestly looks first. Caller holds the mailbox lock.
 */
export async function presentUids(client: ImapFlow, uids: number[]): Promise<Set<number>> {
  if (uids.length === 0) return new Set();
  const found = await client.search({ uid: uids.join(',') }, { uid: true });
  return new Set(Array.isArray(found) ? found : []);
}

/** Throw unless `uid` exists in the selected mailbox. Caller holds the mailbox lock. */
export async function assertUidPresent(
  client: ImapFlow,
  uid: number,
  mailbox: string,
): Promise<void> {
  const present = await presentUids(client, [uid]);
  if (!present.has(uid)) {
    throw new Error(`Email ${uid} not found in "${mailbox}". Nothing was changed.`);
  }
}

/** At most this many `a:b` items in one command: about 5 KB with seven-digit UIDs. */
const MAX_RANGES_PER_COMMAND = 400;
/** At most this many messages asked for by one command, so no single answer grows without bound. */
const MAX_UIDS_PER_COMMAND = 5000;

/**
 * UID sets covering `uids`, one per command. Runs of consecutive UIDs become
 * `first:last`, so a whole 20,000-message mailbox takes four commands, and a
 * scattered match set stays far below any server's line limit.
 */
export function uidRanges(uids: number[]): string[] {
  const commands: string[] = [];
  let ranges: string[] = [];
  let count = 0;
  let i = 0;
  while (i < uids.length) {
    const first = i;
    while (
      i + 1 < uids.length &&
      uids[i + 1] === uids[i] + 1 &&
      count + (i - first + 2) <= MAX_UIDS_PER_COMMAND
    ) {
      i += 1;
    }
    ranges.push(i === first ? String(uids[first]) : `${uids[first]}:${uids[i]}`);
    count += i - first + 1;
    i += 1;
    if (ranges.length >= MAX_RANGES_PER_COMMAND || count >= MAX_UIDS_PER_COMMAND) {
      commands.push(ranges.join(','));
      ranges = [];
      count = 0;
    }
  }
  if (ranges.length > 0) commands.push(ranges.join(','));
  return commands;
}
