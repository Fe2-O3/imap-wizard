import { extractMeetingUrl } from './meeting-url.js';

describe('extractMeetingUrl', () => {
  it('extracts Zoom URL', () => {
    const text = 'Join: https://us04web.zoom.us/j/123456?pwd=abc';
    const result = extractMeetingUrl(text);
    expect(result).toBeDefined();
    expect(result?.url).toBe('https://us04web.zoom.us/j/123456?pwd=abc');
    expect(result?.label).toBe('Zoom');
  });

  it('extracts Google Meet URL', () => {
    const text = 'Meeting at https://meet.google.com/abc-defg-hij';
    const result = extractMeetingUrl(text);
    expect(result).toBeDefined();
    expect(result?.url).toBe('https://meet.google.com/abc-defg-hij');
    expect(result?.label).toBe('Google Meet');
  });

  it('extracts Teams URL', () => {
    const text =
      'Join here: https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc/0?context=%7b%7d';
    const result = extractMeetingUrl(text);
    expect(result).toBeDefined();
    expect(result?.url).toContain('teams.microsoft.com/l/meetup-join');
    expect(result?.label).toBe('Microsoft Teams');
  });

  it('extracts Webex URL', () => {
    const text = 'Webex link: https://example.webex.com/meet/user';
    const result = extractMeetingUrl(text);
    expect(result).toBeDefined();
    expect(result?.url).toBe('https://example.webex.com/meet/user');
    expect(result?.label).toBe('Webex');
  });

  it('returns undefined for text with no meeting URL', () => {
    expect(extractMeetingUrl('Just a regular email about lunch.')).toBeUndefined();
  });

  it('returns undefined for empty string', () => {
    expect(extractMeetingUrl('')).toBeUndefined();
  });

  it('strips trailing punctuation from URLs', () => {
    const text = 'Click here: https://meet.google.com/abc-defg-hij).';
    const result = extractMeetingUrl(text);
    expect(result).toBeDefined();
    expect(result?.url).toBe('https://meet.google.com/abc-defg-hij');
  });

  it('detects Jitsi on jitsi.org and its subdomains only', () => {
    expect(extractMeetingUrl('join https://meet.jitsi.org/room1')?.label).toBe('Jitsi');
    expect(extractMeetingUrl('join https://jitsi.org/room1')?.label).toBe('Jitsi');
    expect(extractMeetingUrl('join https://evil-jitsi.org/abc')).toBeUndefined();
    expect(extractMeetingUrl('join https://notjitsi.org/abc')).toBeUndefined();
  });

  it('keeps dots inside a Zoom passcode and drops a sentence-ending full stop', () => {
    expect(extractMeetingUrl('Join https://my-company.zoom.us/j/123?pwd=ab.cd.1.')?.url).toBe(
      'https://my-company.zoom.us/j/123?pwd=ab.cd.1',
    );
  });

  it('matches hyphenated Zoom company hosts but rejects lookalike hosts', () => {
    expect(extractMeetingUrl('Join https://my-company.zoom.us/j/123')?.label).toBe('Zoom');
    expect(extractMeetingUrl('Join https://evilzoom.us/j/123')).toBeUndefined();
    expect(extractMeetingUrl('Join https://zoom.us.evil.com/j/123')).toBeUndefined();
  });

  it('stays fast on a link made of dots', () => {
    const started = performance.now();
    extractMeetingUrl(`https://zoom.us/j/${'.'.repeat(200_000)}a`);
    extractMeetingUrl(`https://${'a.'.repeat(100_000)}`);
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});
