const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export function spanText(ms: number): string {
  if (ms < MINUTE) return 'under a minute';
  if (ms < HOUR) return `${Math.round(ms / MINUTE)} min`;
  if (ms < DAY) return `${Math.round(ms / HOUR)} h`;
  return `${Math.round(ms / DAY)} d`;
}

export const inText = (target: number, now: number): string | null =>
  target > now ? `in ${spanText(target - now)}` : null;

export const agoText = (at: number, now: number): string =>
  now - at < MINUTE ? 'just now' : `${spanText(now - at)} ago`;

export const parseTime = (value: string | null): number | null => {
  if (value === null) return null;
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : time;
};

export const dayText = (at: number): string =>
  new Date(at).toLocaleDateString([], { day: 'numeric', month: 'short' });

export const eventTimeText = (at: number, now: number): string => {
  const date = new Date(at);
  const time = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (date.toDateString() === new Date(now).toDateString()) return time;
  return `${dayText(at)} ${time}`;
};

export const readTimeText = (at: number, now: number): string =>
  new Date(at).toDateString() === new Date(now).toDateString()
    ? new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    : eventTimeText(at, now);

export const dayTimeText = (at: number): string => {
  const date = new Date(at);
  const day = date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  return `${day} ${date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
};

export const fullDateText = (at: number): string => new Date(at).toLocaleString();

export const addedOn = (iso: string): string =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
