// Adapted from Mailoo (https://github.com/Bitfloo/mailoo), commit eaa5291, LGPL-3.0-or-later.

/**
 * Parse an ISO date in the system timezone when it has no time component.
 * Timed values keep JavaScript's existing parsing behavior.
 */
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

export default function parseLocalDate(
  value: string,
  field: string,
  edge: 'start' | 'end' = 'start',
): Date {
  const match = DATE_ONLY.exec(value);
  const date = new Date(match ? `${value}T${edge === 'end' ? '23:59:59' : '00:00:00'}` : value);
  const rolledOver =
    match !== null &&
    (date.getFullYear() !== Number(match[1]) ||
      date.getMonth() + 1 !== Number(match[2]) ||
      date.getDate() !== Number(match[3]));

  if (Number.isNaN(date.getTime()) || rolledOver) {
    throw new Error(
      `Invalid ${field} date "${value}". Expected ISO 8601, e.g. 2026-02-20 or 2026-02-20T10:00:00`,
    );
  }
  return date;
}
