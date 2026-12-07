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
