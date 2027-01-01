import { describe, expect, it, vi } from 'vitest';

import registerCalendarTools from '../tools/calendar.tool.js';
import type { HooksConfig } from '../types/index.js';
import CalendarService from './calendar.service.js';
import HooksService from './hooks.service.js';

vi.mock('./notifier.service.js', () => ({
  default: class {
    notify = vi.fn().mockResolvedValue(undefined);
    start = vi.fn();
    stop = vi.fn();
  },
}));

const addEvent = vi.fn().mockResolvedValue({ status: 'added', message: 'ok' });
vi.mock('./local-calendar.service.js', () => ({
  default: class {
    addEvent = addEvent;
  },
}));

const mcpLog = vi.fn().mockResolvedValue(undefined);
vi.mock('../logging.js', () => ({ mcpLog: (...a: unknown[]) => mcpLog(...a) }));

const undatedEmail = {
  id: '7',
  subject: 'Lunch?',
  from: { address: 'a@example.com' },
  date: 'date unknown',
  bodyText: 'see you',
  bodyHtml: '',
  attachments: [{ filename: 'x.pdf' }],
};

function calendarPart(method: string, status = 'CONFIRMED', uid = 'event-1'): string {
  return [
    'BEGIN:VCALENDAR',
    `METHOD:${method}`,
    'VERSION:2.0',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    'DTSTART:20261205T100000Z',
    'DTEND:20261205T110000Z',
    `STATUS:${status}`,
    'SUMMARY:Meeting',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
}

function fakeImap() {
  return {
    getEmail: vi.fn().mockResolvedValue(undatedEmail),
    getCalendarParts: vi.fn().mockResolvedValue([]),
    saveEmailAttachments: vi.fn().mockResolvedValue([]),
  };
}
describe('calendar paths with a "date unknown" email', () => {
  it('the hook skips it, saves nothing and never reaches the calendar', async () => {
    addEvent.mockClear();
    const imap = fakeImap();
    const hooks = new HooksService(
      {
        onNewEmail: 'notify',
        preset: 'custom',
        autoCalendar: true,
        calendarName: '',
        calendarAlarmMinutes: 15,
        calendarConfirm: true,
        batchDelay: 1,
        rules: [],
        alerts: { desktop: false, sound: false, urgencyThreshold: 'high', webhookUrl: '' },
      } as unknown as HooksConfig,
      imap as never,
    );
    await (
      hooks as unknown as {
        applyCalendarAction: (e: unknown) => Promise<void>;
      }
    ).applyCalendarAction({ account: 'work', mailbox: 'INBOX', meta: { id: '7' } });
    expect(addEvent).not.toHaveBeenCalled();
    expect(imap.saveEmailAttachments).not.toHaveBeenCalled();
    expect(mcpLog).toHaveBeenCalledWith('warning', 'hooks', expect.stringContaining('no usable'));
    hooks.stop();
  });

  it('add_to_calendar refuses it with a clear message and saves nothing', async () => {
    const imap = fakeImap();
    const local = { addEvent: vi.fn() };
    const handlers = new Map<string, (args: unknown) => Promise<unknown>>();
    const server = {
      registerTool: (name: string, _cfg: unknown, fn: (args: unknown) => Promise<unknown>) => {
        handlers.set(name, fn);
      },
    } as never;
    registerCalendarTools(
      server,
      imap as never,
      { extractFromParts: vi.fn() } as never,
      local as never,
      {} as never,
      false,
    );
    const result = (await handlers.get('add_to_calendar')?.({
      account: 'work',
      email_id: '7',
      mailbox: 'INBOX',
      alarm_minutes: 15,
      save_attachments: true,
    })) as { isError?: boolean; content: { text: string }[] };
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('no usable date or time');
    expect(imap.saveEmailAttachments).not.toHaveBeenCalled();
    expect(local.addEvent).not.toHaveBeenCalled();
  });

  it.each([
    ['METHOD:CANCEL', calendarPart('CANCEL')],
    ['METHOD:REPLY', calendarPart('REPLY')],
    ['STATUS:CANCELLED', calendarPart('REQUEST', 'CANCELLED')],
  ])('the hook skips %s instead of using the email date', async (_label, ics) => {
    addEvent.mockClear();
    mcpLog.mockClear();
    const imap = fakeImap();
    imap.getCalendarParts.mockResolvedValue([ics]);
    const hooks = new HooksService(
      {
        onNewEmail: 'notify',
        preset: 'custom',
        autoCalendar: true,
        calendarName: '',
        calendarAlarmMinutes: 15,
        calendarConfirm: true,
        batchDelay: 1,
        rules: [],
        alerts: { desktop: false, sound: false, urgencyThreshold: 'high', webhookUrl: '' },
      } as unknown as HooksConfig,
      imap as never,
    );
    const didAdd = await (
      hooks as unknown as {
        applyCalendarAction: (e: unknown) => Promise<boolean>;
      }
    ).applyCalendarAction({ account: 'work', mailbox: 'INBOX', meta: { id: '7' } });
    expect(didAdd).toBe(false);
    expect(addEvent).not.toHaveBeenCalled();
    expect(mcpLog).toHaveBeenCalledWith(
      'info',
      'hooks',
      'Calendar: skipping auto-add for 7 (a cancellation or a reply, not an invitation)',
    );
    hooks.stop();
  });

  it.each([
    ['another meeting', 'old'],
    ['and re-issues the same one', 'new'],
  ])('uses the invitation when the same mail cancels %s', async (_what, cancelledUid) => {
    addEvent.mockClear();
    const imap = fakeImap();
    imap.getCalendarParts.mockResolvedValue([
      calendarPart('CANCEL', 'CANCELLED', cancelledUid),
      calendarPart('REQUEST', 'CONFIRMED', 'new'),
    ]);
    const hooks = new HooksService(
      {
        onNewEmail: 'notify',
        preset: 'custom',
        autoCalendar: true,
        calendarName: '',
        calendarAlarmMinutes: 15,
        calendarConfirm: true,
        batchDelay: 1,
        rules: [],
        alerts: { desktop: false, sound: false, urgencyThreshold: 'high', webhookUrl: '' },
      } as unknown as HooksConfig,
      imap as never,
    );
    const didAdd = await (
      hooks as unknown as {
        applyCalendarAction: (e: unknown) => Promise<boolean>;
      }
    ).applyCalendarAction({ account: 'work', mailbox: 'INBOX', meta: { id: '7' } });
    expect(didAdd).toBe(true);
    expect(addEvent).toHaveBeenCalledWith(expect.objectContaining({ icsUid: 'new' }), undefined, {
      confirm: true,
    });
    hooks.stop();
  });

  it('add_to_calendar adds a cancellation when asked and labels it in the answer', async () => {
    const imap = fakeImap();
    imap.getCalendarParts.mockResolvedValue([calendarPart('CANCEL', 'CANCELLED')]);
    const local = { addEvent: vi.fn().mockResolvedValue({ status: 'added', message: 'ok' }) };
    const handlers = new Map<string, (args: unknown) => Promise<unknown>>();
    registerCalendarTools(
      {
        registerTool: (name: string, _cfg: unknown, fn: (args: unknown) => Promise<unknown>) =>
          handlers.set(name, fn),
      } as never,
      imap as never,
      new CalendarService(),
      local as never,
      {} as never,
      false,
    );
    const answer = (await handlers.get('add_to_calendar')?.({
      account: 'work',
      email_id: '7',
      mailbox: 'INBOX',
      alarm_minutes: 15,
      save_attachments: false,
    })) as { content: { text: string }[] };
    expect(local.addEvent).toHaveBeenCalledOnce();
    expect(answer.content[0]?.text).toContain('The invitation in this email is a cancellation');
  });
});
