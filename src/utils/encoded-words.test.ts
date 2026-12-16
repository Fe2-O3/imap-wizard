import { decodeEncodedWords } from './encoded-words.js';

describe('decodeEncodedWords (RFC 2047)', () => {
  it('leaves a value with no encoded word untouched', () => {
    expect(decodeEncodedWords('plain subject = ok')).toBe('plain subject = ok');
  });

  it('decodes a B (base64) word', () => {
    expect(decodeEncodedWords('=?UTF-8?B?Q2Fmw6k=?=')).toBe('Café');
  });

  it('decodes a Q word, with _ as space and =XX as a byte', () => {
    expect(decodeEncodedWords('=?iso-8859-1?Q?Caf=E9_au_lait?=')).toBe('Café au lait');
  });

  it('keeps surrounding plain text and drops the space between adjacent words', () => {
    expect(decodeEncodedWords('Re: =?UTF-8?Q?Hel?= =?UTF-8?Q?lo?= there')).toBe('Re: Hello there');
  });

  it('rejoins a multi-byte character split across two adjacent words', () => {
    // "é" is C3 A9; the first word ends mid-character.
    expect(decodeEncodedWords('=?UTF-8?Q?caf=C3?= =?UTF-8?Q?=A9?=')).toBe('café');
  });

  it('drops the space between adjacent words even in different charsets', () => {
    expect(decodeEncodedWords('=?UTF-8?Q?a?= =?iso-8859-1?Q?b?=')).toBe('ab');
  });

  it('decodes non-Latin charsets', () => {
    expect(decodeEncodedWords('=?UTF-8?B?5pel5pys6Kqe?=')).toBe('日本語');
    expect(decodeEncodedWords('=?koi8-r?B?8NLJ18XU?=')).toBe('Привет');
  });

  it('ignores an RFC 2231 language suffix on the charset', () => {
    expect(decodeEncodedWords('=?UTF-8*en?Q?Hi?=')).toBe('Hi');
  });

  it('leaves a word with an unknown charset as written', () => {
    expect(decodeEncodedWords('=?x-nonsense?Q?abc?=')).toBe('=?x-nonsense?Q?abc?=');
  });

  it('never lets a decoded line break through', () => {
    expect(decodeEncodedWords('=?UTF-8?Q?a=0D=0Ab?=')).toBe('a b');
  });
});

describe('decodeEncodedWords on a huge header', () => {
  it('joins thousands of adjacent words with one concat, not one per word', () => {
    const word = '=?UTF-8?B?QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo=?=';
    const concat = vi.spyOn(Buffer, 'concat');
    const out = decodeEncodedWords(Array(5000).fill(word).join(' '));
    const calls = concat.mock.calls.length;
    concat.mockRestore();
    expect(out).toBe('ABCDEFGHIJKLMNOPQRSTUVWXYZ'.repeat(5000));
    expect(calls).toBeLessThanOrEqual(2);
  });
});
