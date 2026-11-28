import { ago, dayOf } from './time';

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

describe('times as the library and the history show them', () => {
  /** A Monday afternoon, far from any change of the clocks. */
  const NOW = new Date(2026, 5, 15, 15, 30).getTime();
  const MIDNIGHT = new Date(2026, 5, 15).getTime();

  describe('ago', () => {
    const before = (elapsed: number) => ago(NOW - elapsed, NOW);

    it('says "just now" for less than a minute, and for a time that is still to come (another clock)', () => {
      expect(before(0)).toBe('just now');
      expect(before(MINUTE - 1)).toBe('just now');
      expect(before(-5 * MINUTE)).toBe('just now');
    });

    it('counts whole minutes up to the hour, and whole hours up to the day, one of them in the singular', () => {
      expect(before(MINUTE)).toBe('1 minute ago');
      expect(before(2 * MINUTE - 1)).toBe('1 minute ago');
      expect(before(2 * MINUTE)).toBe('2 minutes ago');
      expect(before(HOUR - 1)).toBe('59 minutes ago');
      expect(before(HOUR)).toBe('1 hour ago');
      expect(before(2 * HOUR - 1)).toBe('1 hour ago');
      expect(before(2 * HOUR)).toBe('2 hours ago');
      expect(before(DAY - 1)).toBe('23 hours ago');
    });

    it('says "yesterday" for the second day, counts the days of a week, and gives the date after that', () => {
      expect(before(DAY)).toBe('yesterday');
      expect(before(2 * DAY - 1)).toBe('yesterday');
      expect(before(2 * DAY)).toBe('2 days ago');
      expect(before(7 * DAY - 1)).toBe('6 days ago');
      expect(before(7 * DAY)).toBe(dayOf(NOW - 7 * DAY, NOW));
      expect(before(7 * DAY)).not.toMatch(/ago|day$/);
    });
  });

  describe('dayOf', () => {
    const weekday = (time: number) =>
      new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(time));

    it('calls the day of `now` Today, from its midnight to the next', () => {
      expect(dayOf(NOW, NOW)).toBe('Today');
      expect(dayOf(MIDNIGHT, NOW)).toBe('Today');
      expect(dayOf(MIDNIGHT + DAY - 1, NOW)).toBe('Today');
      // tomorrow is a date like any other
      expect(dayOf(MIDNIGHT + DAY, NOW)).toBe(weekday(MIDNIGHT + DAY));
    });

    it('calls the day before Yesterday, by the calendar and not by the hours gone', () => {
      expect(dayOf(MIDNIGHT - 1, NOW)).toBe('Yesterday');
      expect(dayOf(MIDNIGHT - DAY, NOW)).toBe('Yesterday');
      // a minute past midnight, two minutes ago was yesterday
      expect(dayOf(MIDNIGHT - MINUTE, MIDNIGHT + MINUTE)).toBe('Yesterday');
      expect(dayOf(MIDNIGHT - DAY - 1, NOW)).toBe(weekday(MIDNIGHT - DAY - 1));
    });

    it('gives the weekday and the date within the year, and the year with the date of another one', () => {
      const lastOfYear = new Date(2026, 0, 1).getTime();
      expect(dayOf(lastOfYear, NOW)).toBe(weekday(lastOfYear));
      expect(dayOf(lastOfYear, NOW)).not.toContain('2026');
      expect(dayOf(lastOfYear - 1, NOW)).toContain('2025');
      expect(dayOf(new Date(2027, 0, 1).getTime(), NOW)).toContain('2027');
    });
  });
});
