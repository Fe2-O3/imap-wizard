/**
 * The "stub plain part" rule: a few dozen bytes of "This message requires an
 * HTML-capable reader" shipped next to the real content in HTML. Shared by body
 * selection (which part to read first) and reply quoting (which one to quote).
 */

export const STUB_PLAIN_MAX_BYTES = 200;
export const STUB_PLAIN_RATIO = 5;

/** True when a plain group of `plainBytes` is a stub beside an HTML group of `htmlBytes`. */
export function isStubPlain(plainBytes: number, htmlBytes: number): boolean {
  return (
    htmlBytes > 0 && plainBytes < STUB_PLAIN_MAX_BYTES && htmlBytes > plainBytes * STUB_PLAIN_RATIO
  );
}
