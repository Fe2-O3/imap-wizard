import {
  buildPreview,
  decodeTransferEncoding,
  findPreviewPart,
  PREVIEW_LENGTH,
} from './body-preview.js';

const plain = { key: '1', type: 'text/plain', encoding: '8bit', charset: 'utf-8' };
const html = { key: '1', type: 'text/html', encoding: '7bit', charset: 'utf-8' };
const buf = (s: string) => Buffer.from(s, 'utf-8');

describe('buildPreview', () => {
  it('returns plain text as one line', () => {
    expect(buildPreview(buf('Hello\r\n\r\nworld'), plain)).toBe('Hello world');
  });

  it('caps the preview at PREVIEW_LENGTH characters with an ellipsis', () => {
    const out = buildPreview(buf('word '.repeat(200)), plain) as string;
    expect(out.length).toBeLessThanOrEqual(PREVIEW_LENGTH + 1);
    expect(out.length).toBeGreaterThan(PREVIEW_LENGTH - 5);
    expect(out.endsWith('…')).toBe(true);
  });

  it('strips HTML, dropping head, style and script content', () => {
    const body =
      '<html><head><title>T</title><style>p{color:red}</style></head>' +
      '<body><p>Your <b>invoice</b>, as promised.</p><script>x()</script></body></html>';
    expect(buildPreview(buf(body), html)).toBe('Your invoice, as promised.');
  });

  it('strips markup even when the sender labelled the part text/plain', () => {
    const out = buildPreview(buf('<div><p>Meeting moved to Thursday at noon</p></div>'), plain);
    expect(out).toBe('Meeting moved to Thursday at noon');
  });

  it('survives a cut inside a tag, a style block, and a comment', () => {
    const lead = '<p>Plain readable sentence here.</p>';
    expect(buildPreview(buf(`${lead}<meta name="vie`), html)).toBe('Plain readable sentence here.');
    expect(buildPreview(buf(`${lead}<style>.a{color:re`), html)).toBe(
      'Plain readable sentence here.',
    );
    expect(buildPreview(buf(`${lead}<!--[if mso]><table>`), html)).toBe(
      'Plain readable sentence here.',
    );
  });

  it('omits a markup preview that reduces to residue', () => {
    expect(
      buildPreview(buf('<html><head><meta charset="utf-8"><style>.x{a:b'), html),
    ).toBeUndefined();
  });

  it('decodes entities and drops zero-width padding', () => {
    expect(buildPreview(buf('Say&nbsp;a&#8203;b &#233; &amp; more'), plain)).toBe(
      'Say ab é & more',
    );
  });

  // Message bodies are sender-controlled: a crafted entity must not throw.
  it('does not throw on an out-of-range or surrogate entity', () => {
    for (const bad of ['&#99999999999999;', '&#xFFFFFFFF;', '&#xD800;']) {
      expect(() => buildPreview(buf(`Hello ${bad} there`), plain)).not.toThrow();
      expect(buildPreview(buf(`Hello ${bad} there`), plain)).toContain('Hello');
    }
  });

  it('copes with base64 cut off mid-group', () => {
    const full = Buffer.from('Hello there my friend', 'utf-8').toString('base64');
    const out = buildPreview(buf(full.slice(0, full.length - 3)), {
      ...plain,
      encoding: 'base64',
    });
    expect(out?.startsWith('Hello there')).toBe(true);
  });

  it('copes with a quoted-printable escape cut in half and a severed UTF-8 character', () => {
    expect(
      buildPreview(buf('Price is 5=20dollars=3'), { ...plain, encoding: 'quoted-printable' }),
    ).toBe('Price is 5 dollars');
    const out = buildPreview(buf('Voil=C3=A0 caf=C3'), { ...plain, encoding: 'quoted-printable' });
    expect(out).toBe('Voilà caf');
  });

  it('honours a declared non-UTF-8 charset', () => {
    const latin = Buffer.from([0x43, 0x61, 0x66, 0xe9]);
    expect(buildPreview(latin, { ...plain, charset: 'iso-8859-1' })).toBe('Café');
  });

  it('returns undefined for an empty part', () => {
    expect(buildPreview(buf('   \r\n '), plain)).toBeUndefined();
  });
});

describe('decodeTransferEncoding', () => {
  it('passes 7bit/8bit through untouched', () => {
    expect(decodeTransferEncoding(buf('abc'), '7bit').toString()).toBe('abc');
  });
});

describe('findPreviewPart', () => {
  it('uses section 1 for a single-part message', () => {
    expect(findPreviewPart({ type: 'text/plain', encoding: '7bit' })?.key).toBe('1');
  });

  it('uses section 1 as the first alternative of a multipart', () => {
    const tree = {
      type: 'multipart/alternative',
      childNodes: [
        { part: '1', type: 'text/plain' },
        { part: '2', type: 'text/html' },
      ],
    };
    expect(findPreviewPart(tree)?.key).toBe('1');
  });

  it('uses 1.1 when section 1 is itself a multipart', () => {
    const tree = {
      type: 'multipart/mixed',
      childNodes: [
        {
          part: '1',
          type: 'multipart/alternative',
          childNodes: [{ part: '1.1', type: 'text/plain', parameters: { charset: 'utf-8' } }],
        },
        { part: '2', type: 'application/pdf' },
      ],
    };
    expect(findPreviewPart(tree)).toMatchObject({ key: '1.1', charset: 'utf-8' });
  });

  it('returns undefined when the first part is not text', () => {
    expect(findPreviewPart({ type: 'image/png' })).toBeUndefined();
    expect(findPreviewPart(undefined)).toBeUndefined();
  });
});
