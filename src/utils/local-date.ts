// Adapted from Mailoo (https://github.com/Bitfloo/mailoo), commit eaa5291, LGPL-3.0-or-later.

/** The day at the start of an ISO date, with or without a time after it. */
const ISO_DAY = /^(\d{4}-\d{2}-\d{2})(?=$|[T ])/;

/** JavaScript rolls 30 February into March, which would silently be another day. */
function isRealDay(day: string): boolean {
  const midnight = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(midnight.getTime()) && midnight.toISOString().startsWith(day);
}

/**
 * Parse a date for Calendar and Reminders, which work in the system time zone.
 *
 * JavaScript reads "2026-02-20" as midnight UTC, the evening before in the
 * Americas. Here a date without a time means that local day: its first second,
 * or its last with `edge` "end". A value with a time is read as JavaScript
 * reads it. `field` names the argument in the error.
 */
export default function parseLocalDate(
  value: string,
  field: string,
  edge: 'start' | 'end' = 'start',
): Date {
  const day = ISO_DAY.exec(value)?.[1];
  const date = new Date(
    day === value ? `${value}T${edge === 'end' ? '23:59:59' : '00:00:00'}` : value,
  );
  if (Number.isNaN(date.getTime()) || (day !== undefined && !isRealDay(day))) {
    throw new Error(
      `Invalid ${field} date "${value}". Expected ISO 8601, e.g. 2026-02-20 or 2026-02-20T10:00:00`,
    );
  }
  return date;
}
