import { environmentConfig } from "../configs/environment";

/**
 * Date helpers that work in the organisation's timezone (Africa/Lagos by
 * default) instead of the server clock. The API is hosted on Azure, whose
 * clock runs in UTC, so `new Date().setHours(10)` would mean 11:00 in Lagos.
 * Every scheduler and meeting date calculation goes through these helpers.
 */

export const APP_TIMEZONE = environmentConfig.MEETINGS.TIMEZONE;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface ZonedParts {
  year: number;
  month: number; // 0-based, like Date#getMonth
  day: number;
  weekday: number; // 0 = Sunday
  hour: number;
  minute: number;
}

const partsFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: APP_TIMEZONE,
  hourCycle: "h23",
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
  second: "numeric",
  weekday: "short",
});

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Calendar fields of `date` as seen on a wall clock in APP_TIMEZONE. */
export function zonedParts(date: Date = new Date()): ZonedParts {
  const parts = partsFormatter.formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? "0";

  return {
    year: Number(get("year")),
    month: Number(get("month")) - 1,
    day: Number(get("day")),
    weekday: WEEKDAYS.indexOf(get("weekday")),
    hour: Number(get("hour")),
    minute: Number(get("minute")),
  };
}

/** Offset of APP_TIMEZONE from UTC at `date`, in milliseconds. */
function offsetMs(date: Date): number {
  const p = zonedParts(date);
  const wallClockAsUtc = Date.UTC(
    p.year,
    p.month,
    p.day,
    p.hour,
    p.minute,
    date.getUTCSeconds()
  );
  return wallClockAsUtc - (date.getTime() - date.getUTCMilliseconds());
}

/**
 * The instant at which the APP_TIMEZONE wall clock shows the given date and
 * time. Out-of-range values roll over like Date.UTC (day 32 -> next month).
 */
export function zonedDateTime(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0
): Date {
  const guess = Date.UTC(year, month, day, hour, minute);
  return new Date(guess - offsetMs(new Date(guess)));
}

/** Midnight (in APP_TIMEZONE) of the day containing `date`. */
export function startOfZonedDay(date: Date = new Date()): Date {
  const p = zonedParts(date);
  return zonedDateTime(p.year, p.month, p.day);
}

/** Midnight (in APP_TIMEZONE) `days` calendar days after the day of `date`. */
export function zonedDayStartPlus(date: Date, days: number): Date {
  const p = zonedParts(date);
  return zonedDateTime(p.year, p.month, p.day + days);
}

export function addHours(date: Date, hours: number): Date {
  return new Date(date.getTime() + hours * 60 * 60 * 1000);
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY_MS);
}

/** Day of the month (1-31) of the second Saturday of `month` (0-based). */
export function secondSaturdayDay(year: number, month: number): number {
  // Weekday of the 1st does not depend on timezone, so plain UTC is fine.
  const firstWeekday = new Date(Date.UTC(year, month, 1)).getUTCDay();
  const firstSaturday = 1 + ((6 - firstWeekday + 7) % 7);
  return firstSaturday + 7;
}

/** Parses "HH:MM" into hours and minutes, falling back on bad input. */
export function parseClock(
  value: string,
  fallback: { hour: number; minute: number }
): { hour: number; minute: number } {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return fallback;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return fallback;
  return { hour, minute };
}

/** Parses an ISO date ("2026-11-01") as midnight in APP_TIMEZONE. */
export function parseZonedDate(isoDate: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (!match) return new Date(isoDate);
  return zonedDateTime(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3])
  );
}

/** Formats a date for people (emails, titles) in APP_TIMEZONE. */
export function formatZoned(
  date: Date | string,
  options: Intl.DateTimeFormatOptions
): string {
  return new Date(date).toLocaleString("en-GB", {
    timeZone: APP_TIMEZONE,
    ...options,
  });
}

/** Upper-case month name (e.g. "DECEMBER") of `date` in APP_TIMEZONE. */
export function zonedMonthName(date: Date | string): string {
  return formatZoned(date, { month: "long" }).toUpperCase();
}
