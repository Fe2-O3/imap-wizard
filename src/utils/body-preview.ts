/**
 * Build a short text preview from a partially fetched message body.
 *
 * Listings fetch only the first kilobyte or so of one body part, so every step
 * has to tolerate input that is cut mid-encoding: a base64 stream truncated off
 * a 4-byte boundary, a quoted-printable escape sliced in half, markup that ends
 * inside a tag or a style block.
 *
 * Entity decoding and invisible-padding removal are shared with html.ts; only
 * the truncation-tolerant markup removal lives here.
 *
 * Ported from codefuturist/email-mcp dbea7ec and ec5330a, adapted to this
 * fork's html.ts (whose decodeEntities already refuses unsafe code points).
 */

import { decodeEntities, removeInvisiblePadding } from './html.js';

/**
 * Bytes fetched per message for the preview, before decoding. HTML mail spends
 * its opening kilobyte on head boilerplate, so a small window shows nothing.
 */
export const PREVIEW_PART_BYTES = 1500;

/** Characters kept in the finished preview. */
export const PREVIEW_LENGTH = 200;

/** Markup in a part the sender declared as text/plain (bulk senders do this). */
const LOOKS_LIKE_MARKUP = /<(?:html|body|div|table|style|head|meta|span|p|br)\b/i;

/** Below this many characters, a preview built from markup is residue, not content. */
const MIN_MARKUP_PREVIEW = 20;

/** Markup to plain text, tolerating a cut-off tail. Tags become spaces. */
function stripMarkup(html: string): string {
  return (
    html
      .replace(/<!DOCTYPE[^>]*>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      // Outlook conditional comments are routinely cut off unterminated.
      .replace(/<!--[\s\S]*$/, ' ')
      .replace(/<(head|style|script|title|xml)\b[\s\S]*?<\/\1\s*>/gi, ' ')
      // The cut can land inside a block, leaving no closing tag to match.
      .replace(/<(?:head|style|script|title|xml)\b[\s\S]*$/i, ' ')
      .replace(/<[^>]+>/g, ' ')
      // ...or inside an ordinary tag, which would show as "<meta name=".
      .replace(/<[^>]*$/, ' ')
  );
}

/** Decode quoted-printable, discarding an escape the truncation cut in half. */
function decodeQuotedPrintable(raw: Buffer): Buffer {
  const text = raw
    .toString('latin1')
    .replace(/=\r?\n/g, '')
    // A trailing "=" or "=A" is the start of an escape we did not fetch.
    .replace(/=[0-9A-Fa-f]?$/, '');

  const out: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const hex = text[i] === '=' ? text.slice(i + 1, i + 3) : '';
    if (/^[0-9A-Fa-f]{2}$/.test(hex)) {
      out.push(parseInt(hex, 16));
      i += 2;
    } else {
      out.push(text.charCodeAt(i));
    }
  }
  return Buffer.from(out);
}

/** Decode base64, dropping trailing characters that do not form a whole group. */
function decodeBase64(raw: Buffer): Buffer {
  const cleaned = raw.toString('latin1').replace(/[^A-Za-z0-9+/=]/g, '');
  return Buffer.from(cleaned.slice(0, cleaned.length - (cleaned.length % 4)), 'base64');
}

/** Undo the part's Content-Transfer-Encoding. */
export function decodeTransferEncoding(raw: Buffer, encoding: string | undefined): Buffer {
  switch ((encoding ?? '').toLowerCase()) {
    case 'quoted-printable':
      return decodeQuotedPrintable(raw);
    case 'base64':
      return decodeBase64(raw);
    default:
      return raw;
  }
}

/** Decode bytes with the declared charset; never throws (the cut can split a character). */
export function decodeCharset(buffer: Buffer, charset: string | undefined): string {
  try {
    return new TextDecoder((charset ?? 'utf-8').toLowerCase(), { fatal: false }).decode(buffer);
  } catch {
    // Unknown label: TextDecoder throws on construction.
    return buffer.toString('utf-8');
  }
}

/**
 * Cut the text where a stylesheet begins. Bulk senders glue the preheader and
 * the CSS together with no tag between them, so the readable half is the prefix.
 */
export function cutAtStyleSheet(text: string): string {
  const start = text.search(
    /\/\*|@(?:media|font-face|import|supports)\b|[a-z-]+\s*[,{][^{}]*[:;]/i,
  );
  return start === -1 ? text : text.slice(0, start);
}

/** The body part a preview should be built from. */
export interface PreviewPart {
  /** IMAP section number to fetch. */
  key: string;
  type: string;
  encoding?: string;
  charset?: string;
}

interface StructureNode {
  part?: string;
  type?: string;
  encoding?: string;
  parameters?: { charset?: string };
  childNodes?: StructureNode[];
}

function toPart(node: StructureNode, key: string): PreviewPart | undefined {
  if (!node.type?.startsWith('text/')) return undefined;
  return { key, type: node.type, encoding: node.encoding, charset: node.parameters?.charset };
}

/**
 * Decide which section to fetch for the preview.
 *
 * Section 1 is the body of a single-part message and the first alternative of a
 * multipart. When section 1 is itself a multipart (a few percent of mail) the
 * text sits at 1.1, which needs a second fetch restricted to those messages:
 * asking for a section a message lacks fails the whole batch on Gmail.
 */
export function findPreviewPart(bodyStructure: unknown): PreviewPart | undefined {
  if (!bodyStructure || typeof bodyStructure !== 'object') return undefined;
  const root = bodyStructure as StructureNode;
  const first = root.childNodes?.find((child) => child.part === '1') ?? root;

  if (!first.type?.startsWith('multipart')) return toPart(first, '1');

  const nested = first.childNodes?.find((child) => child.part === '1.1');
  return nested ? toPart(nested, '1.1') : undefined;
}

/** Decode a fetched part into a one-line preview, or undefined if nothing readable. */
export function buildPreview(raw: Buffer, part: PreviewPart): string | undefined {
  const decoded = decodeCharset(decodeTransferEncoding(raw, part.encoding), part.charset);
  // Trust the content over the declared type: text/plain carrying markup would
  // otherwise put raw CSS in the preview.
  const isMarkup = part.type === 'text/html' || LOOKS_LIKE_MARKUP.test(decoded);
  const stripped = isMarkup ? stripMarkup(decoded) : decoded;
  const text = cutAtStyleSheet(
    removeInvisiblePadding(decodeEntities(stripped))
      .replace(/\s+/g, ' ')
      // Every tag became a space, so "<b>word</b>," would read "word ,".
      .replace(/ +([,.;:!?)\]])/g, '$1')
      .trim(),
  )
    // A cut mid-character decodes to U+FFFD: truncation damage, not content.
    .replace(/�+\s*$/, '')
    .trimEnd();

  if (text.length < (isMarkup ? MIN_MARKUP_PREVIEW : 1)) return undefined;
  return text.length > PREVIEW_LENGTH ? `${text.slice(0, PREVIEW_LENGTH).trimEnd()}…` : text;
}
