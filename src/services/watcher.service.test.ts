import { mcpLog } from '../logging.js';
import type { AccountConfig, WatcherConfig } from '../types/index.js';
import eventBus from './event-bus.js';
import WatcherService from './watcher.service.js';

// Track constructed clients so tests can drive their event handlers.
const { instances, connectImpl } = vi.hoisted(() => ({
  instances: [] as {
    handlers: Record<string, (data: unknown) => void>;
    fetch: ReturnType<typeof vi.fn>;
  }[],
  connectImpl: { fn: async (): Promise<void> => undefined },
}));

// Mock imapflow module
vi.mock('imapflow', () => {
  class MockImapFlow {
    usable = true;
    mailbox = { uidNext: 100 };
    handlers: Record<string, (data: unknown) => void> = {};
    connect = vi.fn(() => connectImpl.fn());
    logout = vi.fn().mockResolvedValue(undefined);
    getMailboxLock = vi.fn().mockResolvedValue({ release: vi.fn() });
    fetch = vi.fn().mockImplementation(() => (async function* empty() {})());
    on = vi.fn((event: string, cb: (data: unknown) => void) => {
      this.handlers[event] = cb;
    });

    constructor() {
      instances.push(this);
    }
  }
  return { ImapFlow: MockImapFlow };
});

// Mock logging to prevent side effects
vi.mock('../logging.js', () => ({
  mcpLog: vi.fn().mockResolvedValue(undefined),
}));

// Mock event bus
vi.mock('./event-bus.js', () => ({
  default: { emit: vi.fn() },
}));

const testAccount: AccountConfig = {
  name: 'test',
  email: 'test@example.com',
  username: 'test@example.com',
  password: 'password',
  imap: { host: 'imap.example.com', port: 993, tls: true, starttls: false, verifySsl: true },
  smtp: { host: 'smtp.example.com', port: 465, tls: true, starttls: false, verifySsl: true },
};

describe('WatcherService', () => {
  beforeEach(() => {
    instances.length = 0;
  });

  it('fetches new mail as a UID range, not a sequence range', async () => {
    const config: WatcherConfig = { enabled: true, folders: ['INBOX'], idleTimeout: 1740 };
    const watcher = new WatcherService(config, [testAccount]);
    await watcher.start();

    const client = instances.at(-1);
    if (!client) throw new Error('no ImapFlow client was constructed');

    // uidNext is 100, so lastSeenUid seeds to 99 and the range is "100:*".
    client.handlers.exists({ path: 'INBOX', count: 2, prevCount: 1 });
    await vi.waitFor(() => expect(client.fetch).toHaveBeenCalled());

    // Without { uid: true } as the third argument ImapFlow reads "100:*" as a
    // *sequence* range, which addresses entirely different messages in any
    // mailbox that has ever had a message deleted.
    expect(client.fetch).toHaveBeenCalledWith('100:*', expect.anything(), { uid: true });

    await watcher.stop();
  });

  it('treats any backslash-prefixed flag as a system flag, not a label', async () => {
    const config: WatcherConfig = { enabled: true, folders: ['INBOX'], idleTimeout: 1740 };
    const watcher = new WatcherService(config, [testAccount]);
    await watcher.start();

    const client = instances.at(-1);
    if (!client) throw new Error('no ImapFlow client was constructed');

    client.fetch.mockImplementation(() =>
      (async function* gen() {
        yield {
          uid: 101,
          // \Junk is a real flag on many servers but is absent from the
          // watcher's hardcoded SYSTEM_FLAGS allowlist, so it leaks into
          // labels — while ImapService correctly excludes it.
          flags: new Set(['\\Seen', '\\Junk', 'work']),
          envelope: {
            subject: 'Quarterly report',
            from: [{ name: 'Ada', address: 'ada@example.com' }],
            to: [],
            date: new Date('2026-08-21T08:00:00Z'),
          },
        };
      })(),
    );

    client.handlers.exists({ path: 'INBOX', count: 2, prevCount: 1 });
    await vi.waitFor(() => expect(eventBus.emit).toHaveBeenCalled());

    expect(eventBus.emit).toHaveBeenCalledWith(
      'email:new',
      expect.objectContaining({
        emails: [expect.objectContaining({ id: '101', labels: ['work'] })],
      }),
    );

    await watcher.stop();
  });

  it('republishes IMAP expunge notifications on the event bus', async () => {
    const config: WatcherConfig = { enabled: true, folders: ['INBOX'], idleTimeout: 1740 };
    const watcher = new WatcherService(config, [testAccount]);
    await watcher.start();

    const client = instances.at(-1);
    if (!client) throw new Error('no ImapFlow client was constructed');

    client.handlers.expunge({ path: 'INBOX', seq: 4, uid: 88 });

    expect(eventBus.emit).toHaveBeenCalledWith('email:expunge', {
      account: 'test',
      mailbox: 'INBOX',
      uid: 88,
      seq: 4,
    });

    await watcher.stop();
  });

  it('republishes IMAP flag changes on the event bus', async () => {
    const config: WatcherConfig = { enabled: true, folders: ['INBOX'], idleTimeout: 1740 };
    const watcher = new WatcherService(config, [testAccount]);
    await watcher.start();

    const client = instances.at(-1);
    if (!client) throw new Error('no ImapFlow client was constructed');

    client.handlers.flags({ path: 'INBOX', seq: 7, uid: 91, flags: new Set(['\\Seen']) });

    expect(eventBus.emit).toHaveBeenCalledWith('email:flags', {
      account: 'test',
      mailbox: 'INBOX',
      uid: 91,
      seq: 7,
      flags: ['\\Seen'],
    });
  });

  it('still reports a flag change when the server omits the UID', async () => {
    const config: WatcherConfig = { enabled: true, folders: ['INBOX'], idleTimeout: 1740 };
    const watcher = new WatcherService(config, [testAccount]);
    await watcher.start();

    const client = instances.at(-1);
    if (!client) throw new Error('no ImapFlow client was constructed');

    // Without a UID a consumer cannot key the change — but swallowing the
    // event would leave it believing its cached flags are still valid.
    client.handlers.flags({ path: 'INBOX', seq: 7, flags: new Set(['\\Seen']) });

    expect(eventBus.emit).toHaveBeenCalledWith('email:flags', {
      account: 'test',
      mailbox: 'INBOX',
      uid: undefined,
      seq: 7,
      flags: ['\\Seen'],
    });

    await watcher.stop();
  });

  it('does not start when disabled', async () => {
    const config: WatcherConfig = { enabled: false, folders: ['INBOX'], idleTimeout: 1740 };
    const watcher = new WatcherService(config, [testAccount]);
    await watcher.start();
    expect(watcher.getStatus()).toHaveLength(0);
  });

  it('returns status after start', async () => {
    const config: WatcherConfig = { enabled: true, folders: ['INBOX'], idleTimeout: 1740 };
    const watcher = new WatcherService(config, [testAccount]);
    await watcher.start();
    const status = watcher.getStatus();
    expect(status).toHaveLength(1);
    expect(status[0].account).toBe('test');
    expect(status[0].folder).toBe('INBOX');
    expect(status[0].connected).toBe(true);
    await watcher.stop();
  });

  it('stops all connections', async () => {
    const config: WatcherConfig = { enabled: true, folders: ['INBOX'], idleTimeout: 1740 };
    const watcher = new WatcherService(config, [testAccount]);
    await watcher.start();
    await watcher.stop();
    expect(watcher.getStatus()).toHaveLength(0);
  });

  it('starts idle for multiple folders', async () => {
    const config: WatcherConfig = { enabled: true, folders: ['INBOX', 'Sent'], idleTimeout: 1740 };
    const watcher = new WatcherService(config, [testAccount]);
    await watcher.start();
    const status = watcher.getStatus();
    expect(status).toHaveLength(2);
    await watcher.stop();
  });
});

describe('WatcherService rejected credentials', () => {
  const config: WatcherConfig = { enabled: true, folders: ['INBOX'], idleTimeout: 1740 };

  beforeEach(() => {
    instances.length = 0;
    connectImpl.fn = async () => undefined;
    vi.mocked(mcpLog).mockClear();
    vi.useFakeTimers();
  });

  afterEach(() => {
    connectImpl.fn = async () => undefined;
    vi.useRealTimers();
  });

  it('waits 15 minutes for a wrapped authentication rejection and logs a safe account remedy', async () => {
    connectImpl.fn = async () => {
      throw new Error('outer connect error', {
        cause: Object.assign(new Error('Login failed password-secret'), {
          authenticationFailed: true,
        }),
      });
    };
    const watcher = new WatcherService(config, [testAccount]);
    await watcher.start();

    const errors = vi.mocked(mcpLog).mock.calls.filter(([level]) => level === 'error');
    expect(errors).toHaveLength(1);
    expect(String(errors[0]?.[2])).toContain('test');
    expect(String(errors[0]?.[2])).toContain('imap-wizard account edit "test"');
    expect(String(errors[0]?.[2])).toContain('password probably needs updating');
    expect(String(errors[0]?.[2])).not.toContain('password-secret');

    await vi.advanceTimersByTimeAsync(15 * 60_000 - 1);
    expect(instances).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(instances).toHaveLength(2);
    await watcher.stop();
  });

  it.each([
    ['the server cannot be reached', { code: 'ECONNREFUSED' }],
    // ImapFlow flags every refused login, also one the server calls temporary (RFC 5530).
    [
      'the login is refused for now',
      { authenticationFailed: true, serverResponseCode: 'UNAVAILABLE' },
    ],
  ])('keeps the short backoff when %s', async (_why, details) => {
    connectImpl.fn = async () => {
      throw Object.assign(new Error('server unavailable'), details);
    };
    const watcher = new WatcherService(config, [testAccount]);
    await watcher.start();

    await vi.advanceTimersByTimeAsync(999);
    expect(instances).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(instances).toHaveLength(2);
    await watcher.stop();
  });

  it('cancels the rejected credential wait on stop', async () => {
    connectImpl.fn = async () => {
      throw Object.assign(new Error('login refused'), { authenticationFailed: true });
    };
    const watcher = new WatcherService(config, [testAccount]);
    await watcher.start();
    await watcher.stop();

    await vi.advanceTimersByTimeAsync(15 * 60_000);
    expect(instances).toHaveLength(1);
  });

  it('returns to the short backoff after a good login', async () => {
    let attempts = 0;
    connectImpl.fn = async () => {
      attempts += 1;
      if (attempts === 1) {
        throw Object.assign(new Error('login refused'), { authenticationFailed: true });
      }
      if (attempts === 3) {
        throw Object.assign(new Error('temporary failure'), { code: 'ECONNREFUSED' });
      }
    };
    const watcher = new WatcherService(config, [testAccount]);
    await watcher.start();
    await vi.advanceTimersByTimeAsync(15 * 60_000);
    expect(instances).toHaveLength(2);

    instances[1]?.handlers.close?.({});
    await vi.advanceTimersByTimeAsync(999);
    expect(instances).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(instances).toHaveLength(3);
    await watcher.stop();
  });
});
