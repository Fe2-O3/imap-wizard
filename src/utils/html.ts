/**
 * HTML-to-text conversion for email bodies.
 *
 * Most mail arrives as HTML — 165 of 169 messages in one real mailbox were
 * single-part `text/html` — so this runs on nearly every body the server
 * returns, and undecoded entities show up directly in what the model reads.
 */

/**
 * Named entities worth carrying.
 *
 * The full HTML5 set runs to ~2,000 names, which is not worth embedding for
 * email. This covers the XML five, the Latin-1 letters that German and French
 * senders rely on, and the typographic punctuation that mail composers emit
 * constantly (curly quotes, dashes, ellipsis, zero-width and soft hyphens).
 */
const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  shy: '­',
  zwnj: '‌',
  zwj: '‍',
  // Typographic punctuation
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  bull: '•',
  middot: '·',
  laquo: '«',
  raquo: '»',
  // Arrows — common in newsletter call-to-action links ("Read more &rarr;")
  larr: '←',
  uarr: '↑',
  rarr: '→',
  darr: '↓',
  harr: '↔',
  // Symbols
  copy: '©',
  reg: '®',
  trade: '™',
  euro: '€',
  pound: '£',
  deg: '°',
  times: '×',
  // Latin-1 letters
  auml: 'ä',
  ouml: 'ö',
  uuml: 'ü',
  Auml: 'Ä',
  Ouml: 'Ö',
  Uuml: 'Ü',
  szlig: 'ß',
  agrave: 'à',
  aacute: 'á',
  acirc: 'â',
  aring: 'å',
  aelig: 'æ',
  ccedil: 'ç',
  egrave: 'è',
  eacute: 'é',
  ecirc: 'ê',
  euml: 'ë',
  igrave: 'ì',
  iacute: 'í',
  ntilde: 'ñ',
  ograve: 'ò',
  oacute: 'ó',
  ocirc: 'ô',
  oslash: 'ø',
  ugrave: 'ù',
  uacute: 'ú',
};

/** Matches a named, decimal or hexadecimal character reference. */
const ENTITY_PATTERN = /&(?:#(\d+)|#[xX]([0-9a-fA-F]+)|([a-zA-Z][a-zA-Z0-9]*));/g;

/**
 * Decode HTML character references.
 *
 * Single pass by design: decoding repeatedly would turn the literal text
 * `&amp;lt;` into `<`, when it means the four characters `&lt;`.
 */
export function decodeEntities(text: string): string {
  return text.replace(ENTITY_PATTERN, (match, dec: string, hex: string, name: string) => {
    if (dec !== undefined || hex !== undefined) {
      const code = dec !== undefined ? Number.parseInt(dec, 10) : Number.parseInt(hex, 16);
      // Surrogate halves and anything past the Unicode range would make
      // String.fromCodePoint throw; leave those as written.
      if (!Number.isFinite(code) || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) {
        return match;
      }
      // Private-use characters mean nothing in mail, and stripHtml marks quotes with two of
      // them. Decoding one would let a sender make the rest of a message look quoted, which
      // format="stripped" then deletes.
      if (code >= 0xe000 && code <= 0xf8ff) return '';
      return String.fromCodePoint(code);
    }
    return NAMED_ENTITIES[name] ?? match;
  });
}

/**
 * Invisible formatting characters with no semantic role in an email body.
 *
 * Bulk senders pad the inbox preview line with hundreds of these — zero-width
 * spaces, soft hyphens, combining grapheme joiners. They render as nothing but
 * a model still spends tokens reading them, and they keep otherwise-blank
 * lines from collapsing.
 *
 * Deliberately excludes ZWNJ (U+200C) and ZWJ (U+200D): both are meaningful,
 * ZWJ most visibly in emoji sequences, where dropping it splits a family
 * emoji into separate people.
 */
// Written as an alternation rather than a character class: U+034F is a
// combining mark, and inside a class it can bind to a neighbouring character.
// Escapes rather than literals so the set is visible when reading the source.
const INVISIBLE_PADDING = /\u200B|\u00AD|\u034F|\u2060|\uFEFF/g; // ZWSP, soft hyphen, CGJ, word joiner, BOM

/**
 * Zero-width joiners used as spacing rather than as text.
 *
 * ZWNJ and ZWJ are semantic between letters — ZWJ composes emoji sequences,
 * ZWNJ blocks ligatures in Persian and Indic scripts — so they cannot be
 * removed outright. Used as preview padding they appear next to whitespace or
 * in runs, never between two letters, which is what this matches.
 */
const JOINER_PADDING = /(?<![^\s])[\u200C\u200D]+(?=[\s\u200C\u200D]|$)|(?<=\s)[\u200C\u200D]+/g;

/** Remove invisible padding characters (see INVISIBLE_PADDING, JOINER_PADDING). */
export function removeInvisiblePadding(text: string): string {
  return text.replace(INVISIBLE_PADDING, '').replace(JOINER_PADDING, '');
}

// ---------------------------------------------------------------------------
// HTML to text
//
// What the text keeps (links, quotes, numbered lists, table cells, image names) follows
// codefuturist/email-mcp 256b9d9, 70f9e85 and f43a394. The code is new: those chain regular
// expressions, and crafted mail made them run for minutes. This reads the input once.
// ---------------------------------------------------------------------------

type HtmlToken =
  | { text: string }
  | { text?: undefined; tag: string; name: string; closing: boolean };

/** Elements whose text is machinery, not content. Outlook mail otherwise opens with "96". */
const MACHINERY: Record<string, RegExp> = {
  style: /<\/style/gi,
  script: /<\/script/gi,
  xml: /<\/xml/gi,
  title: /<\/title/gi,
};

/** Splits HTML into tags and text, without comments and machinery. Linear in the input. */
function tokenize(html: string): HtmlToken[] {
  const tokens: HtmlToken[] = [];
  const lastClose = html.lastIndexOf('>');
  // A ">" inside a quoted attribute value does not end the tag. Only a quote right after "=" opens
  // a value, as in browsers: a stray one (`alt=Bob's`) would swallow text up to the next quote.
  // Once a quote turns out never to close, the rest is read without that rule, or every later tag
  // would search to the end.
  let quoteAware = true;
  const tagEnd = (from: number): number => {
    if (quoteAware) {
      const stop = />|=\s*["']/g;
      stop.lastIndex = from;
      for (let m = stop.exec(html); m; m = stop.exec(html)) {
        if (m[0] === '>') return m.index;
        const closing = html.indexOf(m[0].slice(-1), stop.lastIndex);
        if (closing === -1) break;
        stop.lastIndex = closing + 1;
      }
      quoteAware = false;
    }
    return html.indexOf('>', from);
  };

  let pos = 0;
  while (pos < html.length) {
    const open = html.indexOf('<', pos);
    if (open === -1 || open > lastClose) {
      // Cut off inside a comment: the rest is not content.
      const cut = html.indexOf('<!--', pos);
      tokens.push({ text: cut === -1 ? html.slice(pos) : html.slice(pos, cut) });
      break;
    }
    if (open > pos) tokens.push({ text: html.slice(pos, open) });

    if (html.startsWith('<!--', open)) {
      const end = html.indexOf('-->', open + 2);
      if (end === -1) break;
      pos = end + 3;
    } else if (/[a-zA-Z/]/.test(html.charAt(open + 1))) {
      const end = tagEnd(open + 1);
      const tag = html.slice(open, end + 1);
      const name = /^<\/?([a-zA-Z][^\s/>]*)/.exec(tag)?.[1]?.toLowerCase() ?? '';
      const closing = tag.startsWith('</');
      pos = end + 1;
      // `<title/>` and `<xml/>` hold nothing. Browsers ignore the slash, but then hide the whole
      // mail. Script and style stay strict: their source must never pass for text.
      const empty = tag.endsWith('/>') && (name === 'title' || name === 'xml');
      const machinery =
        closing || empty || !Object.hasOwn(MACHINERY, name) ? undefined : MACHINERY[name];
      if (machinery) {
        machinery.lastIndex = pos;
        const close = machinery.exec(html);
        const after = close ? html.indexOf('>', close.index) : -1;
        // Never closed: a body cut to size ends like this, and the rest is its source.
        if (after === -1) break;
        pos = after + 1;
      } else {
        tokens.push({ tag, name, closing });
      }
    } else if (/[!?]/.test(html.charAt(open + 1))) {
      pos = html.indexOf('>', open) + 1;
    } else {
      // "1 < 2" is text.
      tokens.push({ text: '<' });
      pos = open + 1;
    }
  }
  return tokens;
}

/** One attribute of a tag, decoded and on one line, or '' when it is not there. */
function attribute(tag: string, wanted: string): string {
  const pattern = /([^\s=>"'/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  pattern.lastIndex = 1;
  pattern.exec(tag); // the tag name
  for (let m = pattern.exec(tag); m; m = pattern.exec(tag)) {
    if (m[1]?.toLowerCase() === wanted) {
      return decodeEntities(m[2] ?? m[3] ?? m[4] ?? '')
        .replace(/\s+/g, ' ')
        .trim();
    }
  }
  return '';
}

/** Scheme, www. and a trailing slash are display noise, not a different link. */
function comparableUrl(value: string): string {
  return value
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/\/$/, '');
}

function linkText(text: string, href: string): string {
  if (!href || /^(?:#|javascript:|data:|cid:)/i.test(href)) return text;
  if (/^mailto:/i.test(href)) {
    const address = href.slice('mailto:'.length).trim();
    return !text || text.toLowerCase() === address.toLowerCase() ? address : `[${text}](${href})`;
  }
  return !text || comparableUrl(text) === comparableUrl(href) ? href : `[${text}](${href})`;
}

/**
 * Text for an image. One shipped with the mail is worth a mention even unnamed; a remote one
 * without a name is nearly always a tracking pixel or a spacer.
 */
function imageText(tag: string): string {
  const alt = attribute(tag, 'alt');
  if (alt) return `[image: ${alt}]`;
  return /^cid:/i.test(attribute(tag, 'src')) ? '[image]' : '';
}

const PARAGRAPH_TAGS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const LINE_TAGS = new Set(['div', 'tr', 'table', 'thead', 'tbody', 'tfoot']);
const CELL_TAGS = new Set(['td', 'th']);

// Quote boundaries go into the text as private-use characters; a walk over the finished lines
// turns them into "> " prefixes.
const QUOTE_OPEN = '\uE000';
const QUOTE_CLOSE = '\uE001';
const QUOTE_MARKS = /[\uE000\uE001]/g;
/** Deeper quotes keep this many ">": crafted nesting would otherwise blow the text up. */
const MAX_QUOTE_DEPTH = 10;

/** `text` without the given characters at its end. A regex would be slow on long runs. */
function trimEndOf(text: string, chars: string): string {
  let end = text.length;
  while (end > 0 && chars.includes(text.charAt(end - 1))) end -= 1;
  return end === text.length ? text : text.slice(0, end);
}

/** Collects the text. Breaks between blocks and cells wait until there is text after them. */
class TextBuilder {
  private readonly parts: string[] = [];

  /** Several boundaries in a row make one separator, and a line break outranks a cell. */
  private pending: 'line' | 'cell' | undefined;

  /** Whether the last part is text of the mail, rather than a break of our own. */
  private endsInSource = false;

  boundary(kind: 'line' | 'cell'): void {
    if (this.pending !== 'line') this.pending = kind;
  }

  /** Text from the mail. White space right after a boundary only lays out the source. */
  text(raw: string): void {
    const text = this.pending ? raw.trimStart() : raw;
    if (!text) return;
    if (this.pending === 'cell') {
      this.trimEnd(' \t\n');
      if (this.parts.length > 0) this.parts.push(' | ');
    } else if (this.pending === 'line') {
      // Line breaks of the source count for nothing here; the ones we added stay.
      if (this.endsInSource) this.parts.push(trimEndOf(this.parts.pop() ?? '', ' \t\n'));
      this.trimEnd(' \t');
      this.parts.push('\n');
    }
    this.pending = undefined;
    this.endsInSource = true;
    this.parts.push(text);
  }

  /** Line breaks and markers of our own. */
  layout(text: string): void {
    if (this.pending === 'cell' && text.trim() === '') return;
    if (this.pending === 'line') this.parts.push('\n');
    this.pending = undefined;
    this.endsInSource = false;
    this.parts.push(text);
  }

  toString(): string {
    return this.parts.join('');
  }

  private trimEnd(chars: string): void {
    while (this.parts.length > 0) {
      const last = trimEndOf(this.parts.pop() as string, chars);
      if (last) {
        this.parts.push(last);
        return;
      }
    }
  }
}

/** Turns the quote markers into "> " line prefixes, nesting into "> > ". */
function applyQuoteMarkers(text: string): string {
  if (!text.includes(QUOTE_OPEN) && !text.includes(QUOTE_CLOSE)) return text;
  let depth = 0;
  const out: string[] = [];
  for (const line of text.split('\n')) {
    const marked = line.includes(QUOTE_OPEN) || line.includes(QUOTE_CLOSE);
    for (const mark of line.match(QUOTE_MARKS) ?? []) {
      depth = mark === QUOTE_OPEN ? depth + 1 : Math.max(0, depth - 1);
    }
    const content = marked ? line.replace(QUOTE_MARKS, '').trim() : line;
    if (content.trim()) out.push('> '.repeat(Math.min(depth, MAX_QUOTE_DEPTH)) + content);
    else if (!marked) out.push(line);
  }
  return out.join('\n');
}

export interface StripHtmlOptions {
  /** Keep where links lead, as `[text](address)`. On by default. */
  links?: boolean;
  /** Mark quotes with "> " and split table cells with " | ". On by default. */
  markers?: boolean;
}

/**
 * Convert an HTML body to readable plain text.
 *
 * Structure survives as text: links as `[text](address)`, quotes as "> ", numbered lists,
 * table cells split by " | ", images by name. Everything else is dropped. Entities are decoded
 * after the tags are gone, so an encoded angle bracket is never taken for markup.
 */
export function stripHtml(
  html: string,
  { links = true, markers = true }: StripHtmlOptions = {},
): string {
  // Marker characters in the input are impostors.
  const tokens = tokenize(html.replace(QUOTE_MARKS, ''));
  const clean = (raw: string): string =>
    decodeEntities(raw)
      .replace(INVISIBLE_PADDING, '')
      // Layout tables emit rows of non-breaking spaces; one inside a sentence stays a space.
      .replace(/\u00A0/g, ' ')
      .replace(/\r\n?/g, '\n');

  // For each token, the index of the next <a> or </a> after it: an anchor that another one
  // interrupts was never closed, and its text is then ordinary text.
  const nextAnchor = new Int32Array(tokens.length);
  for (let i = tokens.length - 1, next = -1; i >= 0; i -= 1) {
    nextAnchor[i] = next;
    const token = tokens[i] as HtmlToken;
    if (token.text === undefined && token.name === 'a') next = i;
  }

  const out = new TextBuilder();
  /** Open lists: the number of the last item, or undefined for bullets. */
  const lists: { ordered: boolean; count: number }[] = [];

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i] as HtmlToken;
    if (token.text !== undefined) {
      out.text(clean(token.text));
      continue;
    }
    const { tag, name, closing } = token;
    const close = nextAnchor[i] as number;
    const closer = tokens[close];
    if (name === 'a' && !closing && closer?.text === undefined && closer?.closing) {
      let inner = '';
      for (const part of tokens.slice(i + 1, close)) {
        if (part.text !== undefined) inner += clean(part.text);
        else if (part.name === 'img') inner += attribute(part.tag, 'alt');
        else if (part.name === 'br' || PARAGRAPH_TAGS.has(part.name) || LINE_TAGS.has(part.name)) {
          inner += ' ';
        } else if (CELL_TAGS.has(part.name) || part.name === 'li') inner += ' ';
      }
      const text = inner.replace(/\s+/g, ' ');
      if (links) {
        const link = linkText(text.trim(), attribute(tag, 'href').replace(/ /g, '%20'));
        // White space at the edges of the link still separates it from its neighbours.
        if (text.startsWith(' ')) out.text(' ');
        out.text(link);
        if (text.length > 1 && text.endsWith(' ')) out.text(' ');
        i = close;
      }
    } else if (name === 'img') {
      out.text(imageText(tag));
    } else if (name === 'br') {
      out.layout('\n');
    } else if (PARAGRAPH_TAGS.has(name)) {
      out.layout('\n\n');
    } else if (LINE_TAGS.has(name)) {
      out.boundary('line');
    } else if (CELL_TAGS.has(name)) {
      if (markers) out.boundary('cell');
    } else if (name === 'hr') {
      out.layout('\n---\n');
    } else if (name === 'blockquote') {
      const mark = closing ? QUOTE_CLOSE : QUOTE_OPEN;
      out.layout(markers ? `\n${mark}\n` : '\n');
    } else if (name === 'ol' || name === 'ul') {
      if (closing) lists.pop();
      else lists.push({ ordered: name === 'ol', count: 0 });
      out.layout('\n');
    } else if (name === 'li' && !closing) {
      const list = lists.at(-1);
      if (list) list.count += 1;
      out.layout(list?.ordered ? `\n${list.count}. ` : '\n• ');
    }
  }

  return applyQuoteMarkers(out.toString().replace(JOINER_PADDING, ''))
    .split('\n')
    .map((line) => trimEndOf(line, ' \t'))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/\n{2,}(?=(?:\d+\. |• ))/g, '\n') // a list reads as one block
    .trim();
}
