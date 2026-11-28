// Times as the library and the history show them.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const clockWithSeconds = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' });
const day = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
const dayWithYear = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const full = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' });

/** How long ago `time` was, roughly, as of `now`: "just now", "5 minutes ago", "yesterday", then the date. */
export function ago(time: number, now: number): string {
  const elapsed = now - time;
  const count = (n: number, unit: string): string => `${n} ${unit}${n === 1 ? '' : 's'} ago`;
  if (elapsed < MINUTE) return 'just now';
  if (elapsed < HOUR) return count(Math.floor(elapsed / MINUTE), 'minute');
  if (elapsed < DAY) return count(Math.floor(elapsed / HOUR), 'hour');
  if (elapsed < 2 * DAY) return 'yesterday';
  if (elapsed < 7 * DAY) return count(Math.floor(elapsed / DAY), 'day');
  return dayOf(time, now);
}

/** The day of `time`: "Today", "Yesterday", "Tue 10 Nov", and with the year when it is not this one. */
export function dayOf(time: number, now: number): string {
  const date = new Date(time);
  const today = new Date(now);
  const midnight = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  if (time >= midnight && time < midnight + DAY) return 'Today';
  if (time >= midnight - DAY && time < midnight) return 'Yesterday';
  return date.getFullYear() === today.getFullYear() ? day.format(date) : dayWithYear.format(date);
}

/** The time of day, to the minute, or to the second. */
export function timeOf(time: number, seconds = false): string {
  return (seconds ? clockWithSeconds : clock).format(new Date(time));
}

/** The date and the time, in full. */
export function dateAndTime(time: number): string {
  return full.format(new Date(time));
}
