/**
 * What the server has already told us about messages, for the two facts a
 * listing needs from EVERY match before it can cut a page: when the message
 * arrived (to sort by date) and whether it carries an attachment (to filter).
 *
 * Neither changes for a given (UIDVALIDITY, UID). One instance belongs to one
 * connection: some servers give every mailbox the same UIDVALIDITY, so after a
 * reconnect it cannot prove that this is still the same mailbox.
 *
 * Which messages exist, and their flags, always come from the live SEARCH and
 * FETCH; this never answers for a message the server did not just return.
 */
export const MAX_REMEMBERED_FACTS = 200_000;

export interface MailboxFacts {
  /** INTERNALDATE in epoch milliseconds, by UID. */
  dates: Map<number, number>;
  attachments: Map<number, boolean>;
}

const newFacts = (): MailboxFacts => ({ dates: new Map(), attachments: new Map() });
const sizeOf = ({ dates, attachments }: MailboxFacts): number => dates.size + attachments.size;

export default class MessageFacts {
  /** Least recently used mailbox first. */
  private readonly mailboxes = new Map<string, { uidValidity: string; facts: MailboxFacts }>();

  constructor(private readonly maxFacts = MAX_REMEMBERED_FACTS) {}

  /**
   * The facts for one mailbox. Without a UIDVALIDITY nothing is remembered.
   *
   * The limit is applied here, before the caller adds what it is about to
   * fetch: other mailboxes go first, longest unused first, and a mailbox that
   * is over the limit by itself starts again.
   */
  for(mailbox: string, uidValidity: string | undefined): MailboxFacts {
    if (!uidValidity) return newFacts();
    const known = this.mailboxes.get(mailbox);
    this.mailboxes.delete(mailbox);
    const facts =
      known?.uidValidity === uidValidity && sizeOf(known.facts) <= this.maxFacts
        ? known.facts
        : newFacts();
    let total = sizeOf(facts);
    this.mailboxes.forEach((other) => {
      total += sizeOf(other.facts);
    });
    // eslint-disable-next-line no-restricted-syntax
    for (const [name, other] of this.mailboxes) {
      if (total <= this.maxFacts) break;
      total -= sizeOf(other.facts);
      this.mailboxes.delete(name);
    }
    this.mailboxes.set(mailbox, { uidValidity, facts });
    return facts;
  }
}
