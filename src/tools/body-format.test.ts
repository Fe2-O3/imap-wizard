import { describe, expect, it } from 'vitest';
import {
  applyBodyFormat,
  DEFAULT_BATCH_BODY_CHARS,
  DEFAULT_BODY_CHARS,
  windowBody,
} from './body-format.js';

describe('windowBody', () => {
  const body = 'abcdefghij'.repeat(10); // 100 characters

  it('returns a body that fits untouched', () => {
    expect(windowBody(body, { maxLength: 100 })).toBe(body);
    expect(windowBody(body)).toBe(body);
  });

  it('cuts at maxLength and says how much is left', () => {
    const out = windowBody(body, { maxLength: 30 });
    expect(out.startsWith(body.slice(0, 30))).toBe(true);
    expect(out).toContain('70 more characters');
    expect(out).toContain('increase maxLength');
  });

  it('uses the caller hint, with the offset of the next unread character', () => {
    const out = windowBody(body, { maxLength: 30, continueHint: (next) => `offset=${next}` });
    expect(out).toContain('70 more characters — offset=30');
  });

  it('reads on from an offset, and the pieces join back into the whole body', () => {
    const pieces: string[] = [];
    let offset = 0;
    for (let i = 0; i < 10 && offset < body.length; i += 1) {
      const out = windowBody(body, { maxLength: 40, offset, continueHint: (n) => `next=${n}` });
      const text = out.replace(/^\(continuing from character \d+ of \d+\)\n\n/, '');
      const cut = text.indexOf('\n\n… (');
      pieces.push(cut === -1 ? text : text.slice(0, cut));
      const next = /next=(\d+)/.exec(out);
      offset = next ? Number(next[1]) : body.length;
    }
    expect(pieces.join('')).toBe(body);
  });

  it('says where a continued piece starts, and has no hint on the last piece', () => {
    const out = windowBody(body, { maxLength: 40, offset: 80 });
    expect(out).toBe(`(continuing from character 80 of 100)\n\n${body.slice(80)}`);
  });

  it('says so when the offset is past the end, instead of returning nothing', () => {
    expect(windowBody(body, { maxLength: 40, offset: 500 })).toContain('nothing more');
  });

  it('never splits an emoji at either edge of the window', () => {
    const emoji = `ab${'😀'.repeat(10)}`; // each emoji is two UTF-16 units
    const first = windowBody(emoji, { maxLength: 3, continueHint: (n) => `next=${n}` });
    expect(first.startsWith('ab\n\n… (')).toBe(true);
    expect(first).toContain('next=2');
    const second = windowBody(emoji, { maxLength: 4, offset: 3 });
    expect(second).toContain('(continuing from character 2 of 22)');
    expect(second).toContain('😀😀');
    expect(second).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])/);
  });
});

describe('applyBodyFormat', () => {
  const html = `<html><head><style>${'.a{color:red}'.repeat(500)}</style></head><body><p>Hello <b>there</b></p></body></html>`;

  it('text format converts an HTML-only email instead of returning its markup', () => {
    const out = applyBodyFormat(undefined, html, 'text');
    expect(out).toBe('Hello there');
  });

  it('full format still returns the original HTML', () => {
    expect(applyBodyFormat(undefined, html, 'full')).toBe(html);
  });

  it('accepts a plain number as the cap, as before', () => {
    const out = applyBodyFormat('x'.repeat(500), undefined, 'text', 100);
    expect(out).toContain('400 more characters');
  });

  it('keeps the default caps large enough for ordinary mail', () => {
    expect(DEFAULT_BODY_CHARS).toBeGreaterThanOrEqual(10_000);
    expect(DEFAULT_BATCH_BODY_CHARS).toBeGreaterThanOrEqual(4_000);
    expect(DEFAULT_BATCH_BODY_CHARS).toBeLessThanOrEqual(DEFAULT_BODY_CHARS);
  });
});
