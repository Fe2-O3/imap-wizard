/**
 * Turns a fetched message body into what a tool returns: the format asked for,
 * and no more of it than the caller can afford.
 *
 * A model reads every character a tool returns, so the defaults here are the
 * cheap ones: plain text rather than raw HTML, and a cap on the length. A
 * caller can ask for the original, a higher cap, or the next piece.
 */

import { stripHtml } from '../utils/html.js';

export type BodyFormat = 'full' | 'text' | 'stripped';

/**
 * Characters of one body returned by get_email when no maxLength is given.
 * Set high on purpose: an ordinary email, even a long newsletter, comes back
 * whole, as it always did. The cap is there for the multi-megabyte body that
 * would fill a model's context in one call.
 */
export const DEFAULT_BODY_CHARS = 100_000;

/** Characters per message returned by get_emails and get_thread when no maxLength is given. */
export const DEFAULT_BATCH_BODY_CHARS = 20_000;

/** Removes quoted reply chains and signatures from plain text. */
export function stripReplyChain(text: string): string {
  const lines = text.split('\n');
  const stopIdx = lines.findIndex((l) => /^--\s*$/.test(l) || /^_{3,}\s*$/.test(l));
  const relevant = stopIdx === -1 ? lines : lines.slice(0, stopIdx);
  return relevant
    .filter((l) => !l.startsWith('>'))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export interface BodyWindow {
  /** Most characters to return. Left out, nothing is cut. */
  maxLength?: number;
  /** Characters to skip from the start, to read on after a cut. */
  offset?: number;
  /**
   * What the caller should do to read the rest, given the offset of the next
   * unread character. Left out, the hint says to raise maxLength.
   */
  continueHint?: (nextOffset: number) => string;
}

/**
 * Cuts a body to the window asked for and says what was left out. A cut never
 * lands between the two halves of a surrogate pair, so an emoji is not split.
 */
export function windowBody(body: string, window: BodyWindow = {}): string {
  const total = body.length;
  let start = Math.max(0, Math.min(window.offset ?? 0, total));
  if (start > 0 && start < total && isLowSurrogate(body.charCodeAt(start))) start -= 1;

  const max = window.maxLength;
  let end = max !== undefined && max > 0 ? Math.min(total, start + max) : total;
  if (end < total && end > start && isLowSurrogate(body.charCodeAt(end))) end -= 1;

  if (start === 0 && end === total) return body;
  if (start >= total) {
    return `(nothing more: the body is ${total} characters long and offset=${window.offset} is past its end)`;
  }

  const before = start > 0 ? `(continuing from character ${start} of ${total})\n\n` : '';
  const remaining = total - end;
  if (remaining === 0) return `${before}${body.slice(start, end)}`;
  const how = window.continueHint
    ? window.continueHint(end)
    : 'increase maxLength to read the full body';
  return `${before}${body.slice(start, end)}\n\n… (${remaining} more characters — ${how})`;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

/**
 * Applies the requested body format, then the window.
 *
 * - full:     the original as sent: the plain-text part, or the raw HTML when there is none
 * - text:     prefers bodyText; converts bodyHtml to plain text if needed
 * - stripped: like text, but also removes quoted reply chains and signatures
 *
 * `window` may be a number, the cap on the length.
 */
export function applyBodyFormat(
  bodyText: string | undefined,
  bodyHtml: string | undefined,
  format: BodyFormat,
  window?: number | BodyWindow,
): string {
  let body: string;

  if (format === 'full') {
    body = bodyText ?? bodyHtml ?? '(no content)';
  } else {
    // Both halves present: prefer the html-derived text only when it is
    // materially richer than the plain alternative. Marketing mail ships a
    // token one-line plain part beside the real content; taking that stub
    // literally reports a placeholder as the email. The ratio is deliberately
    // concrete so this decision is testable, not a feeling.
    const MATERIAL_RATIO = 1.5;
    const derived = bodyHtml ? stripHtml(bodyHtml) : undefined;
    const useDerived =
      derived !== undefined &&
      (bodyText === undefined ||
        // Judged without link addresses: tracking links alone would make any HTML look richer.
        (derived.length > bodyText.length * MATERIAL_RATIO &&
          stripHtml(bodyHtml ?? '', { links: false }).length > bodyText.length * MATERIAL_RATIO));
    const base = useDerived ? derived : (bodyText ?? derived ?? '(no content)');
    // A mail that is one big quote (some senders indent that way) is shown, not blanked.
    body = format === 'stripped' ? stripReplyChain(base) || base : base;
  }

  return windowBody(body, typeof window === 'number' ? { maxLength: window } : window);
}
