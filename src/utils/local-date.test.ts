import { afterEach, describe, expect, it } from 'vitest';

import parseLocalDate from './local-date.js';

const originalTimezone = process.env.TZ;

afterEach(() => {
  if (originalTimezone === undefined) delete process.env.TZ;
  else process.env.TZ = originalTimezone;
});

describe('parseLocalDate', () => {
  it.each(['America/Los_Angeles', 'UTC'])('reads date-only values in %s', (timezone) => {
    process.env.TZ = timezone;

    const date = parseLocalDate('2026-02-28', 'dueDate');

    expect(date.getFullYear()).toBe(2026);
    expect(date.getMonth()).toBe(1);
    expect(date.getDate()).toBe(28);
    expect(date.getHours()).toBe(0);
    expect(date.getMinutes()).toBe(0);
  });

  it('uses the last second of a date-only end value on a daylight saving day', () => {
    process.env.TZ = 'America/Los_Angeles';

    const start = parseLocalDate('2026-03-08', 'from');
    const end = parseLocalDate('2026-03-08', 'to', 'end');

    expect(start.toString()).toContain('Mar 08 2026 00:00:00');
    expect(end.toString()).toContain('Mar 08 2026 23:59:59');
    expect(end.getTime() - start.getTime()).toBe(22 * 60 * 60 * 1000 + 59 * 60 * 1000 + 59 * 1000);
  });

  it('preserves timestamps with a time component', () => {
    process.env.TZ = 'America/Los_Angeles';

    expect(parseLocalDate('2026-02-28T10:15:30Z', 'from').toISOString()).toBe(
      '2026-02-28T10:15:30.000Z',
    );
  });

  it.each(['2026-02-30', '2026-02-30T10:00:00', '2026-13-01', '31.12.2020', 'not a date'])(
    'rejects invalid value %s',
    (value) => {
      expect(() => parseLocalDate(value, 'date')).toThrow('Invalid date');
    },
  );
});
