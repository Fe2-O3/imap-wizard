import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ script: '' }));

vi.mock('node:child_process', () => {
  const custom = Symbol.for('nodejs.util.promisify.custom');
  const execFile = Object.assign(vi.fn(), {
    [custom]: (_file: string, args: string[]) => {
      state.script = args[1] ?? '';
      return Promise.resolve({ stdout: '[]', stderr: '' });
    },
  });
  return { execFile };
});

import LocalCalendarService from './local-calendar.service.js';
import RemindersService from './reminders.service.js';

const originalPlatform = process.platform;
const originalTimezone = process.env.TZ;

beforeEach(() => {
  Object.defineProperty(process, 'platform', { value: 'darwin' });
  process.env.TZ = 'America/Los_Angeles';
  state.script = '';
});

afterEach(() => {
  Object.defineProperty(process, 'platform', { value: originalPlatform });
  if (originalTimezone === undefined) delete process.env.TZ;
  else process.env.TZ = originalTimezone;
});

describe('local date service inputs', () => {
  it('uses local start and end of day for calendar date-only filters', async () => {
    await new LocalCalendarService().listEvents({ from: '2026-03-08', to: '2026-03-08' });

    expect(state.script).toContain('set hours of fromDate to 0');
    expect(state.script).toContain('set day of fromDate to 8');
    expect(state.script).toContain('set hours of toDate to 23');
    expect(state.script).toContain('set minutes of toDate to 59');
    expect(state.script).toContain('set seconds of toDate to 59');
  });

  it('uses the local day for date-only reminder due dates', async () => {
    await new RemindersService().addReminder(
      { title: 'Due today', dueDate: '2026-03-08' },
      { confirm: false },
    );

    expect(state.script).toContain('set month of dueD to 3');
    expect(state.script).toContain('set day of dueD to 8');
    expect(state.script).toContain('set hours of dueD to 0');
  });

  it.each([
    () => new LocalCalendarService().listEvents({ from: '2026-02-30' }),
    () => new LocalCalendarService().listEvents({ to: '31.12.2020' }),
    () => new RemindersService().addReminder({ title: 'Bad date', dueDate: '2026-02-30' }),
  ])('rejects an invalid date before calling the system app', async (operation) => {
    await expect(operation()).rejects.toThrow('Invalid');
    expect(state.script).toBe('');
  });
});
