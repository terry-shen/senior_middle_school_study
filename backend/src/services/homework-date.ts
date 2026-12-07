/**
 * Homework dates are Beijing calendar days. Retention is independent of the
 * selected homework date: it always starts at the first successful submission.
 */

export const HOMEWORK_RETENTION_DAYS = 7;
export const HOMEWORK_DATE_WINDOW_DAYS = 7;
export const HOMEWORK_NEAR_EXPIRY_HOURS = 48;

const TZ_OFFSET_MS = 8 * 3600 * 1000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function beijingDateKey(date: Date): string {
  return new Date(date.getTime() + TZ_OFFSET_MS).toISOString().slice(0, 10);
}

export function parseHomeworkDate(value: unknown): string {
  if (typeof value !== 'string' || !DATE_RE.test(value)) {
    throw new Error('作业日期格式非法');
  }
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new Error('作业日期非法');
  }
  return value;
}

export function allowedHomeworkDates(now = new Date()): string[] {
  const beijing = new Date(now.getTime() + TZ_OFFSET_MS);
  const start = Date.UTC(
    beijing.getUTCFullYear(),
    beijing.getUTCMonth(),
    beijing.getUTCDate()
  );
  return Array.from({ length: HOMEWORK_DATE_WINDOW_DAYS }, (_, index) =>
    new Date(start - index * 24 * 3600 * 1000).toISOString().slice(0, 10)
  );
}

export function isAllowedHomeworkDate(value: unknown, now = new Date()): boolean {
  try {
    const key = parseHomeworkDate(value);
    return allowedHomeworkDates(now).includes(key);
  } catch {
    return false;
  }
}

export function computeHomeworkExpiry(submittedAt: Date): Date {
  return new Date(submittedAt.getTime() + HOMEWORK_RETENTION_DAYS * 24 * 3600 * 1000);
}

export function remainingMs(expiresAt: Date, now = new Date()): number {
  return Math.max(0, expiresAt.getTime() - now.getTime());
}

export function isNearExpiry(expiresAt: Date, now = new Date()): boolean {
  return remainingMs(expiresAt, now) > 0 &&
    remainingMs(expiresAt, now) <= HOMEWORK_NEAR_EXPIRY_HOURS * 3600 * 1000;
}
