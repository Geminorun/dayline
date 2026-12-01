import { describe, expect, it } from 'vitest';
import { monthCalendarDates } from '../src/index.js';

describe('bounded Monday-first month calendar', () => {
  it('includes leap days and adjacent months in a fixed six-week grid', () => {
    const dates = monthCalendarDates('2024-02-18');
    expect(dates).toHaveLength(42);
    expect(dates[0]).toBe('2024-01-29');
    expect(dates[41]).toBe('2024-03-10');
    expect(dates).toContain('2024-02-29');
    expect(monthCalendarDates('2025-02-01')).not.toContain('2025-02-29');
  });
  it('crosses years without applying the JavaScript 0–99 year offset', () => {
    expect(monthCalendarDates('0099-12-01')).toContain('0100-01-01');
    expect(monthCalendarDates('2026-12-01')).toContain('2027-01-01');
  });
  it('leaves cells beyond the supported year range empty', () => {
    expect(monthCalendarDates('0001-01-01')[0]).toBe('0001-01-01');
    const dates = monthCalendarDates('9999-12-01');
    expect(dates).toHaveLength(42);
    expect(dates.filter(Boolean).at(-1)).toBe('9999-12-31');
    expect(dates.at(-1)).toBeNull();
  });
});
