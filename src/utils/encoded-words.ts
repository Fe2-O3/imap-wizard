/**
 * RFC 2047 encoded-word decoding for header values (`=?charset?B|Q?text?=`).
 *
 * ImapFlow already decodes the envelope (subject, address names). Raw header
 * blocks, which this server reads for header rules and `get_email`'s `headers`,
 * arrive exactly as sent. Uses the platform TextDecoder, so no new dependency.
 *
 * Ported from codefuturist/email-mcp ce5736d, which used libmime instead.
 */

import { sanitizeInline } from './sanitize-text.js';

const ENCODED_WORD = /=\?([^?\s]+)\?([bBqQ])\?([^?\s]*)\?=/g;

/** Bytes of the text of one encoded word. */
function wordBytes(encoding: string, text: string): Buffer {
  if (encoding.toLowerCase() === 'b') return Buffer.from(text, 'base64');
  const out: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const hex = text[i] === '=' ? text.slice(i + 1, i + 3) : '';
    if (/^[0-9A-Fa-f]{2}$/.test(hex)) {
      out.push(parseInt(hex, 16));
      i += 2;
    } else {
      out.push(text[i] === '_' ? 0x20 : text.charCodeAt(i) & 0xff);
    }
  }
  return Buffer.from(out);
}

/** Decode bytes in `charset`, or undefined when the charset is unknown. */
function decodeBytes(bytes: Buffer, charset: string): string | undefined {
  try {
    return new TextDecoder(charset, { fatal: false }).decode(bytes);
  } catch {
    return undefined;
  }
}

/**
 * Decode every encoded word in a header value.
 *
 * Whitespace between two adjacent encoded words is not content (RFC 2047
 * section 6.2) and is dropped. Adjacent words in one charset are decoded
 * together, because a multi-byte character may be split across them. A word
 * with an unknown charset stays as written. Decoded line breaks and control
 * characters are removed: the value is sender-controlled.
 */
export function decodeEncodedWords(value: string): string {
  if (!value.includes('=?')) return value;

  const matches = [...value.matchAll(ENCODED_WORD)];
  if (matches.length === 0) return value;

  let out = '';
  let cursor = 0;
  let i = 0;
  while (i < matches.length) {
    const first = matches[i];
    const start = first.index ?? 0;
    const between = value.slice(cursor, start);
    // Plain text before this word, unless only whitespace separates two words.
    out += i > 0 && /^\s*$/.test(between) ? '' : between;

    // Gather the run of adjacent words that share a charset.
    const charset = first[1].replace(/\*.*$/, '');
    let end = start + first[0].length;
    const pieces = [wordBytes(first[2], first[3])];
    let j = i + 1;
    while (j < matches.length) {
      const next = matches[j];
      const gap = value.slice(end, next.index ?? 0);
      if (
        !/^\s*$/.test(gap) ||
        next[1].replace(/\*.*$/, '').toLowerCase() !== charset.toLowerCase()
      ) {
        break;
      }
      pieces.push(wordBytes(next[2], next[3]));
      end = (next.index ?? 0) + next[0].length;
      j += 1;
    }

    const decoded = decodeBytes(Buffer.concat(pieces), charset);
    out += decoded === undefined ? value.slice(start, end) : decoded;
    cursor = end;
    i = j;
  }
  out += value.slice(cursor);

  return sanitizeInline(out, Number.POSITIVE_INFINITY);
}
