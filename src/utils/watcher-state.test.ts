import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname } from 'node:path';

let WATCHER_STATE_FILE: string;
let readWatermark: typeof import('./watcher-state.js').readWatermark;
let resolveBaselineUid: typeof import('./watcher-state.js').resolveBaselineUid;
let writeWatermark: typeof import('./watcher-state.js').writeWatermark;
let originalStateHome: string | undefined;

beforeAll(async () => {
  originalStateHome = process.env.XDG_STATE_HOME;
  process.env.XDG_STATE_HOME = await mkdtemp(`${tmpdir()}/imap-wizard-watcher-state-`);
  vi.resetModules();
  const config = await import('../config/xdg.js');
  WATCHER_STATE_FILE = config.WATCHER_STATE_FILE;
  ({ readWatermark, resolveBaselineUid, writeWatermark } = await import('./watcher-state.js'));
});

afterAll(() => {
  if (originalStateHome === undefined) delete process.env.XDG_STATE_HOME;
  else process.env.XDG_STATE_HOME = originalStateHome;
});

describe('watcher watermarks', () => {
  beforeEach(async () => {
    await rm(WATCHER_STATE_FILE, { force: true });
    await rm(`${WATCHER_STATE_FILE}.lock`, { force: true });
  });

  it('writes private, atomic state and never lowers a watermark', async () => {
    await writeWatermark('account one', 'INBOX', '9', 10);
    await writeWatermark('account one', 'INBOX', '9', 7);

    expect(await readWatermark('account one', 'INBOX')).toMatchObject({
      uidValidity: '9',
      lastSeenUid: 10,
    });
    expect((await stat(WATCHER_STATE_FILE)).mode & 0o777).toBe(0o600);
    expect(JSON.parse(await readFile(WATCHER_STATE_FILE, 'utf8')).watermarks).toHaveProperty(
      Buffer.from(JSON.stringify(['account one', 'INBOX'])).toString('base64url'),
    );
  });

  it('ignores missing or damaged state and resets invalid or out of range saved UIDs', async () => {
    expect(await readWatermark('test', 'INBOX')).toBeUndefined();
    await mkdir(dirname(WATCHER_STATE_FILE), { recursive: true });
    await chmod(dirname(WATCHER_STATE_FILE), 0o700);
    await writeFile(WATCHER_STATE_FILE, '{broken');
    expect(await readWatermark('test', 'INBOX')).toBeUndefined();

    const stored = { uidValidity: '3', lastSeenUid: 150, updatedAt: '' };
    expect(
      resolveBaselineUid({ inMemoryLastSeenUid: 0, stored, uidValidity: '3', uidNext: 101 }),
    ).toBe(100);
    expect(
      resolveBaselineUid({ inMemoryLastSeenUid: 0, stored, uidValidity: '4', uidNext: 101 }),
    ).toBe(100);
    expect(
      resolveBaselineUid({
        inMemoryLastSeenUid: 0,
        stored: { ...stored, lastSeenUid: 80 },
        uidValidity: '3',
        uidNext: 101,
      }),
    ).toBe(80);
  });
});
