// Slates are keyed by US Eastern calendar day.
const TZ = 'America/New_York';

/** YYYY-MM-DD in US Eastern time. */
export function etDate(d: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

/** YYYYMMDD in US Eastern time (ESPN scoreboard format). */
export function etCompact(d: Date = new Date()): string {
  return etDate(d).replace(/-/g, '');
}

export function formatGameTime(iso: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: TZ,
    weekday: 'short',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(iso));
}

export function formatDay(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(y, m - 1, d)),
  );
}

/** A Monday–Sunday week in US Eastern time. offset 0 = this week, 1 = last week, and so on. */
export function etWeek(offset = 0, now: Date = new Date()): { from: string; to: string; label: string; offset: number } {
  const [y, m, d] = etDate(now).split('-').map(Number);
  const today = new Date(Date.UTC(y, m - 1, d));
  const sinceMonday = (today.getUTCDay() + 6) % 7;
  const start = new Date(today.getTime() - (sinceMonday + 7 * Math.max(0, offset)) * 86400e3);
  const end = new Date(start.getTime() + 6 * 86400e3);
  const ymd = (x: Date) => x.toISOString().slice(0, 10);
  const fmt = (x: Date) => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(x);
  return { from: ymd(start), to: ymd(end), label: `${fmt(start)} – ${fmt(end)}`, offset: Math.max(0, offset) };
}
