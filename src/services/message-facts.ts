/**
 * What the server has already told us about messages, for the two facts a
 * listing needs from EVERY match before it can cut a page: when the message
 * arrived (to sort by date) and whether it carries an attachment (to filter).
 *
 * Neither changes for a given (UIDVALIDITY, UID), so there is no freshness
 * model: a new UIDVALIDITY drops the mailbox, and nothing else invalidates.
 * Which messages exist, and their flags, always come from the live SEARCH and
 * FETCH; this never answers for a message the server did not just return.
 *
 * In memory only, and bounded: about 100 bytes a message.
 */
export const MAX_REMEMBERED_MESSAGES = 200_000;

export interface MailboxFacts {
  /** INTERNALDATE in epoch milliseconds, by UID. */
  dates: Map<number, number>;
  attachments: Map<number, boolean>;
}

const newFacts = (): MailboxFacts => ({ dates: new Map(), attachments: new Map() });

export default class MessageFacts {
  /** Least recently used mailbox first. */
  private readonly mailboxes = new Map<string, { uidValidity: string; facts: MailboxFacts }>();

  constructor(private readonly maxMessages = MAX_REMEMBERED_MESSAGES) {}

  /** The facts for one mailbox. Without a UIDVALIDITY nothing is remembered. */
  for(account: string, mailbox: string, uidValidity: string | undefined): MailboxFacts {
    if (!uidValidity) return newFacts();
    const key = JSON.stringify([account, mailbox]);
    const known = this.mailboxes.get(key);
    const entry = known?.uidValidity === uidValidity ? known : { uidValidity, facts: newFacts() };
    this.mailboxes.delete(key);
    this.trim(entry.facts);
    this.mailboxes.set(key, entry);
    return entry.facts;
  }

  /** Forget whole mailboxes, longest unused first, until the rest fit beside `current`. */
  private trim(current: MailboxFacts): void {
    let total = current.dates.size + current.attachments.size;
    this.mailboxes.forEach(({ facts }) => {
      total += facts.dates.size + facts.attachments.size;
    });
    // eslint-disable-next-line no-restricted-syntax
    for (const [key, { facts }] of this.mailboxes) {
      if (total <= this.maxMessages) break;
      total -= facts.dates.size + facts.attachments.size;
      this.mailboxes.delete(key);
    }
  }
}
