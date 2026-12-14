export interface DailyMoment {
  id: string;
  date: string;
  time: string | null;
  createdAt: string;
}
/** Unknown times stay unknown and follow explicitly timed moments. */
export function selectDailyMoments<T extends DailyMoment>(
  moments: readonly T[],
  date: string,
): T[] {
  return moments
    .filter((moment) => moment.date === date)
    .sort(
      (a, b) =>
        (a.time ?? '99:99').localeCompare(b.time ?? '99:99', 'en') ||
        a.createdAt.localeCompare(b.createdAt, 'en') ||
        a.id.localeCompare(b.id, 'en'),
    );
}
