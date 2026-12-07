import {
  allowedHomeworkDates,
  beijingDateKey,
  computeHomeworkExpiry,
  isAllowedHomeworkDate,
  parseHomeworkDate,
} from '../../src/services/homework-date';

describe('homework dates', () => {
  it('uses the Beijing calendar day at the UTC day boundary', () => {
    expect(beijingDateKey(new Date('2026-11-24T15:59:59.000Z'))).toBe('2026-11-24');
    expect(beijingDateKey(new Date('2026-11-24T16:00:00.000Z'))).toBe('2026-11-25');
  });

  it('allows today and the previous six Beijing days', () => {
    const now = new Date('2026-11-25T02:00:00.000Z'); // Beijing 10:00 on 11/25
    expect(allowedHomeworkDates(now)).toEqual([
      '2026-11-25',
      '2026-11-24',
      '2026-11-23',
      '2026-11-22',
      '2026-11-21',
      '2026-11-20',
      '2026-11-19',
    ]);
    expect(isAllowedHomeworkDate('2026-11-19', now)).toBe(true);
    expect(isAllowedHomeworkDate('2026-11-18', now)).toBe(false);
    expect(isAllowedHomeworkDate('2026-11-26', now)).toBe(false);
  });

  it('rejects malformed and impossible dates', () => {
    for (const value of ['2026/11/25', '2026-11-25T00:00:00Z', '2026-02-30', '2026-13-01', '']) {
      expect(() => parseHomeworkDate(value)).toThrow(/日期/);
    }
  });

  it('expires exactly seven days after the first submission', () => {
    const submittedAt = new Date('2026-11-25T12:34:56.789Z');
    expect(computeHomeworkExpiry(submittedAt).toISOString()).toBe('2026-12-02T12:34:56.789Z');
  });
});
