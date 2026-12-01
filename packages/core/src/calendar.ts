import { dateOrdinal } from './index.js';
import { MAX_DAY, MIN_DAY, ordinalDate } from './views.js';

/** A bounded, Monday-first month grid, independent of host timezone. */
export function monthCalendarDates(date: string): (string | null)[] {
  const first = dateOrdinal(date.slice(0, 7) + '-01');
  const start = first - ((first - 1) % 7);
  return Array.from({ length: 42 }, (_, index) => {
    const day = start + index;
    return day >= MIN_DAY && day <= MAX_DAY ? ordinalDate(day) : null;
  });
}
