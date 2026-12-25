import { addDays, addMonths, format, getDaysInMonth } from 'date-fns';
import type { NostrEvent } from '@nostrify/nostrify';
import { eventTribeId } from '@/lib/eventVisibility';

/**
 * A series is a bounded set of independent events, one per date. There is no parent record
 * and nothing is generated later: every date is published up front as its own kind 36959
 * event, and the dates are linked only by public tags on each of them:
 *
 *   ["d", "vv-<token>-003"]            stable, colon-free, derived from token and ordinal
 *   ["series", "<token>", "3", "6"]    this is date 3 of 6
 *   ["start_tzid", "America/Detroit"]  the zone the local times were chosen in
 *
 * The other dates' addresses follow from one event's tags, so they are found with a single
 * author-scoped `#d` lookup.
 */

/** The most dates one series may have. The same bound applies to planning and to reading. */
export const MAX_SERIES_DATES = 26;

export type SeriesRepeat = 'none' | 'weekly' | 'biweekly' | 'monthly-date' | 'monthly-weekday' | 'custom';

export const SERIES_REPEATS: ReadonlyArray<{ value: SeriesRepeat; label: string }> = [
  { value: 'none', label: 'Does not repeat' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'biweekly', label: 'Every other week' },
  { value: 'monthly-date', label: 'Monthly, on the same date' },
  { value: 'monthly-weekday', label: 'Monthly, on the same weekday' },
  { value: 'custom', label: 'Custom dates' },
];

export type SeriesEnd = { type: 'count'; count: number } | { type: 'until'; until: string };

export interface SeriesProposal {
  /** Local calendar dates (`yyyy-MM-dd`), ascending, each once. Never more than the bound. */
  dates: string[];
  /** Periods the pattern has no date in, worded for the organizer ("February 2027 has no 31st"). */
  gaps: string[];
  /** The plan asks for more dates than a series may have. */
  tooMany: boolean;
  /** Why no dates could be proposed yet, worded for the organizer. */
  problem?: string;
}

// --- calendar dates -------------------------------------------------------------------------

// Noon, so that no clock change can move a calendar date.
const toDate = (value: string): Date => {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year, month - 1, day, 12);
};
const toValue = (date: Date): string => format(date, 'yyyy-MM-dd');

/** A real calendar date written `yyyy-MM-dd`. */
export function isCalendarDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && toValue(toDate(value)) === value;
}

/** A wall-clock time written `HH:mm`. */
export function isClockTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth'];
const nthOf = (day: number) => Math.ceil(day / 7);
const daySuffix = (day: number) => (day % 10 === 1 && day !== 11 ? 'st' : day % 10 === 2 && day !== 12 ? 'nd' : day % 10 === 3 && day !== 13 ? 'rd' : 'th');

/** What a pattern means for this first date: "Monthly on the second Saturday". */
export function describeRepeat(repeat: SeriesRepeat, anchor: string): string {
  if (!isCalendarDate(anchor)) return SERIES_REPEATS.find(option => option.value === repeat)?.label ?? '';
  const date = toDate(anchor);
  switch (repeat) {
    case 'weekly': return `Every ${format(date, 'EEEE')}`;
    case 'biweekly': return `Every other ${format(date, 'EEEE')}`;
    case 'monthly-date': return `Monthly on the ${date.getDate()}${daySuffix(date.getDate())}`;
    case 'monthly-weekday': return `Monthly on the ${ORDINALS[nthOf(date.getDate()) - 1]} ${format(date, 'EEEE')}`;
    case 'custom': return 'On the dates you list';
    default: return 'Does not repeat';
  }
}

/**
 * The dates a plan proposes. Every date is derived from the first one (the anchor), never
 * from the previous date: a monthly series that starts on the 31st has no date in a month
 * without one and is back on the 31st after it, and a "fifth Friday" series skips the months
 * that have four.
 */
export function proposeDates(repeat: SeriesRepeat, anchor: string, end: SeriesEnd | null, customDates: string[] = []): SeriesProposal {
  if (!isCalendarDate(anchor)) return { dates: [], gaps: [], tooMany: false, problem: 'Choose the first date.' };
  if (repeat === 'none') return { dates: [anchor], gaps: [], tooMany: false };

  if (repeat === 'custom') {
    const dates = [...new Set([anchor, ...customDates.filter(isCalendarDate)])].sort();
    return { dates: dates.slice(0, MAX_SERIES_DATES), gaps: [], tooMany: dates.length > MAX_SERIES_DATES };
  }

  if (!end) return { dates: [anchor], gaps: [], tooMany: false, problem: 'Choose how many dates, or the last day.' };
  if (end.type === 'count' && (!Number.isInteger(end.count) || end.count < 1)) {
    return { dates: [anchor], gaps: [], tooMany: false, problem: 'The number of dates must be 1 or more.' };
  }
  if (end.type === 'until' && (!isCalendarDate(end.until) || end.until < anchor)) {
    return { dates: [anchor], gaps: [], tooMany: false, problem: 'The last day must be on or after the first date.' };
  }

  const first = toDate(anchor);
  const day = first.getDate();
  const weekday = first.getDay();
  const nth = nthOf(day);

  /** The date of period `index`, or the reason that period has none. */
  const candidate = (index: number): string | { gap: string } => {
    if (repeat === 'weekly' || repeat === 'biweekly') return toValue(addDays(first, index * (repeat === 'weekly' ? 7 : 14)));
    const month = addMonths(new Date(first.getFullYear(), first.getMonth(), 1, 12), index);
    const days = getDaysInMonth(month);
    const label = format(month, 'MMMM yyyy');
    if (repeat === 'monthly-date') {
      return day <= days
        ? toValue(new Date(month.getFullYear(), month.getMonth(), day, 12))
        : { gap: `${label} has no ${day}${daySuffix(day)}` };
    }
    const dayOfMonth = 1 + ((weekday - month.getDay() + 7) % 7) + (nth - 1) * 7;
    return dayOfMonth <= days
      ? toValue(new Date(month.getFullYear(), month.getMonth(), dayOfMonth, 12))
      : { gap: `${label} has no ${ORDINALS[nth - 1]} ${format(first, 'EEEE')}` };
  };

  const dates: string[] = [];
  const gaps: string[] = [];
  let tooMany = end.type === 'count' && end.count > MAX_SERIES_DATES;
  const wanted = end.type === 'count' ? Math.min(end.count, MAX_SERIES_DATES) : Infinity;
  // Bounded whatever the pattern: a fifth weekday exists in about one month in three.
  for (let index = 0; index < MAX_SERIES_DATES * 12 && dates.length < wanted; index++) {
    const next = candidate(index);
    if (typeof next !== 'string') {
      // A month past the last day is not a gap in the series, it is after it.
      if (end.type === 'until' && format(addMonths(new Date(first.getFullYear(), first.getMonth(), 1, 12), index), 'yyyy-MM') > end.until.slice(0, 7)) break;
      gaps.push(next.gap);
      continue;
    }
    if (end.type === 'until' && next > end.until) break;
    if (dates.length === MAX_SERIES_DATES) {
      tooMany = true;
      break;
    }
    dates.push(next);
  }
  return { dates, gaps, tooMany };
}

/** "Sat, Jan 9, 2027" for a `yyyy-MM-dd` date. */
export function formatCalendarDate(value: string): string {
  return isCalendarDate(value) ? format(toDate(value), 'EEE, MMM d, yyyy') : value;
}

// --- local time in a named zone ---------------------------------------------------------------

/** The IANA zone the browser's local calendar is in. */
export function localTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

export function isTimeZone(zone: string | undefined): zone is string {
  if (!zone || zone.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

interface WallClock { year: number; month: number; day: number; hour: number; minute: number }

function wallClockIn(zone: string, ms: number): WallClock {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date(ms));
  const part = (type: string) => Number(parts.find(entry => entry.type === type)?.value);
  return { year: part('year'), month: part('month'), day: part('day'), hour: part('hour') % 24, minute: part('minute') };
}

const asUtc = (clock: WallClock) => Date.UTC(clock.year, clock.month - 1, clock.day, clock.hour, clock.minute);

/** The local date and time of an instant (unix seconds) in `zone`. */
export function localDateTimeIn(zone: string, timestamp: number): { date: string; time: string } {
  const clock = wallClockIn(zone, timestamp * 1000);
  const pad = (value: number, length = 2) => String(value).padStart(length, '0');
  return { date: `${pad(clock.year, 4)}-${pad(clock.month)}-${pad(clock.day)}`, time: `${pad(clock.hour)}:${pad(clock.minute)}` };
}

/**
 * The instant (unix seconds) at which the clocks in `zone` show `date` `time`.
 *
 * `shifted` is true when they never do: the hour skipped when clocks go forward. The instant
 * returned is then the one a browser picks (the time read with the offset from before the
 * change), and the organizer is asked to correct it. A time that happens twice, when clocks
 * go back, is its first occurrence.
 */
export function zonedStart(date: string, time: string, zone: string): { timestamp: number; shifted: boolean } {
  const [year, month, day] = date.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  // The offsets in force a day either side cover any change in between.
  const offsets = [wall - 86_400_000, wall + 86_400_000].map(ms => asUtc(wallClockIn(zone, ms)) - ms);
  const candidates = [...new Set(offsets)].map(offset => wall - offset).sort((a, b) => a - b);
  const exact = candidates.filter(ms => asUtc(wallClockIn(zone, ms)) === wall);
  if (exact.length) return { timestamp: exact[0] / 1000, shifted: false };
  return { timestamp: candidates[candidates.length - 1] / 1000, shifted: true };
}

export interface PlannedDate {
  /** Local calendar date in the series' zone. */
  date: string;
  /** Unix seconds. */
  start: number;
  /** The local time does not exist on this date; it has to be corrected or skipped. */
  shifted: boolean;
}

/** The start of each proposed date that was not skipped, at the same local time in `zone`. */
export function planDates(dates: string[], skipped: Iterable<string>, time: string, zone: string): PlannedDate[] {
  const left = new Set(skipped);
  return dates.filter(date => !left.has(date)).map(date => ({ date, ...zonedStart(date, time, zone) }))
    .map(({ date, timestamp, shifted }) => ({ date, start: timestamp, shifted }));
}

/** What the organizer chose in the form's Repeat section. Dates only: nothing here is published as such. */
export interface SeriesSettings {
  repeat: SeriesRepeat;
  endType: 'count' | 'until';
  count: string;
  until: string;
  /** Further dates of a custom series (the form's own date is always one of them). */
  customDates: string[];
  /** Proposed dates the organizer left out. */
  skipped: string[];
}

export const NO_SERIES: SeriesSettings = { repeat: 'none', endType: 'count', count: '', until: '', customDates: [], skipped: [] };

/** The proposal for the form's settings, and the start of every date that is not skipped. */
export function seriesPlanOf(settings: SeriesSettings, anchor: string, time: string, zone: string): { proposal: SeriesProposal; planned: PlannedDate[] } {
  const end: SeriesEnd | null = settings.endType === 'count'
    ? (settings.count.trim() ? { type: 'count', count: Number(settings.count) } : null)
    : (settings.until ? { type: 'until', until: settings.until } : null);
  const proposal = proposeDates(settings.repeat, anchor, end, settings.customDates);
  const planned = isClockTime(time) && !proposal.problem ? planDates(proposal.dates, settings.skipped, time, zone) : [];
  return { proposal, planned };
}

// --- the tags that link the dates ---------------------------------------------------------------

export interface SeriesRef {
  token: string;
  /** 1-based position of this date in the series. */
  ordinal: number;
  total: number;
}

const TOKEN = /^[0-9a-z]{6,32}$/;
const dTagOf = (event: NostrEvent) => event.tags.find(([name]) => name === 'd')?.[1] ?? '';

/** A random token shared by the dates of one series. It carries no meaning and no colon. */
export function newSeriesToken(): string {
  return [...crypto.getRandomValues(new Uint8Array(6))].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

/** The `d` value of date `ordinal` of a series: stable, and free of the colons event ids are split on. */
export function seriesDTag(token: string, ordinal: number): string {
  return `vv-${token}-${String(ordinal).padStart(3, '0')}`;
}

/** The public tags that make an event one date of a series. */
export function seriesTags(series: SeriesRef, zone: string): string[][] {
  return [['series', series.token, String(series.ordinal), String(series.total)], ['start_tzid', zone]];
}

/**
 * The series an event says it belongs to, or null. Only bounded, well-formed metadata is
 * accepted, and only when the event's own `d` value is the one that metadata implies, so a
 * series tag copied onto some other event links nothing.
 */
export function seriesOf(event: NostrEvent): SeriesRef | null {
  if (event.kind !== 36959) return null;
  const tag = event.tags.find(([name]) => name === 'series');
  if (!tag) return null;
  const [, token = '', ordinalText = '', totalText = ''] = tag;
  if (!TOKEN.test(token) || !/^[1-9]\d{0,2}$/.test(ordinalText) || !/^[1-9]\d{0,2}$/.test(totalText)) return null;
  const ordinal = Number(ordinalText);
  const total = Number(totalText);
  if (total < 2 || total > MAX_SERIES_DATES || ordinal > total) return null;
  if (dTagOf(event) !== seriesDTag(token, ordinal)) return null;
  return { token, ordinal, total };
}

/** The zone a series' local times were chosen in, when the event names a real one. */
export function seriesZoneOf(event: NostrEvent): string | null {
  const zone = event.tags.find(([name]) => name === 'start_tzid')?.[1];
  return isTimeZone(zone) ? zone : null;
}

/** The `d` values of every date of a series, in order. */
export function seriesDTags(series: SeriesRef): string[] {
  return Array.from({ length: series.total }, (_, index) => seriesDTag(series.token, index + 1));
}

export interface SeriesMember { ordinal: number; event: NostrEvent }

export interface SeriesMembers {
  /** The dates that were found and belong to the series, by start time. */
  members: SeriesMember[];
  /** Ordinals no record was found for. */
  missing: number[];
  /** Ordinals whose newest record does not belong to the series it sits in. */
  conflicting: number[];
}

/**
 * Which of `candidates` are dates of `source`'s series. A date belongs when it has the same
 * author, the same tribe, the same token and total, and sits at the address its ordinal
 * implies. Someone else's event that reuses the token is not part of the series, whatever
 * its tags say. One record per address is kept, the newest.
 */
export function seriesMembers(
  source: NostrEvent, candidates: NostrEvent[], isValid: (event: NostrEvent) => boolean = () => true,
): SeriesMembers {
  const series = seriesOf(source);
  if (!series) return { members: [], missing: [], conflicting: [] };
  const tribe = eventTribeId(source);
  const ordinalOf = new Map(seriesDTags(series).map((dTag, index) => [dTag, index + 1]));

  const newest = new Map<number, NostrEvent>();
  for (const candidate of candidates) {
    if (candidate.kind !== 36959 || candidate.pubkey !== source.pubkey) continue;
    const ordinal = ordinalOf.get(dTagOf(candidate));
    if (!ordinal) continue;
    const current = newest.get(ordinal);
    if (!current || candidate.created_at > current.created_at || (candidate.created_at === current.created_at && candidate.id < current.id)) {
      newest.set(ordinal, candidate);
    }
  }

  const members: SeriesMember[] = [];
  const missing: number[] = [];
  const conflicting: number[] = [];
  for (let ordinal = 1; ordinal <= series.total; ordinal++) {
    const event = newest.get(ordinal);
    if (!event) {
      missing.push(ordinal);
      continue;
    }
    const own = seriesOf(event);
    const belongs = !!own && own.token === series.token && own.total === series.total && own.ordinal === ordinal
      && eventTribeId(event) === tribe && isValid(event);
    if (belongs) members.push({ ordinal, event });
    else conflicting.push(ordinal);
  }
  const startOf = (event: NostrEvent) => Number(event.tags.find(([name]) => name === 'start')?.[1]) || 0;
  members.sort((a, b) => startOf(a.event) - startOf(b.event) || a.ordinal - b.ordinal);
  return { members, missing, conflicting };
}

export type SeriesScope = 'this' | 'future' | 'all';

/**
 * The dates a change with `scope` applies to, given the dates of the series that were found.
 * "Future" means this date and every date that starts at or after it. `event` itself is
 * always among them, as its newest known record.
 */
export function scopeMembers(event: NostrEvent, members: SeriesMember[], scope: SeriesScope): SeriesMember[] {
  const series = seriesOf(event);
  const startOf = (record: NostrEvent) => Number(record.tags.find(([name]) => name === 'start')?.[1]) || 0;
  const own = members.find(member => member.event.pubkey === event.pubkey && dTagOf(member.event) === dTagOf(event))
    ?? { ordinal: series?.ordinal ?? 1, event };
  if (!series || scope === 'this') return [own];
  const others = members.filter(member => member !== own && (scope === 'all' || startOf(member.event) >= startOf(own.event)));
  return [own, ...others].sort((a, b) => startOf(a.event) - startOf(b.event) || a.ordinal - b.ordinal);
}

// --- cancellation and earlier revisions ---------------------------------------------------------

/** The documented status value of a canceled event (`["status", "canceled"]`). */
export const CANCELED_STATUS = 'canceled';

/** Whether the organizer canceled this event. Both English spellings are read. */
export function isEventCanceled(event: NostrEvent): boolean {
  const status = event.tags.find(([name]) => name === 'status')?.[1]?.trim().toLowerCase();
  return status === 'canceled' || status === 'cancelled';
}

/** How many earlier revision ids an edited event keeps. */
export const MAX_SUPERSEDED = 20;
const EVENT_ID = /^[0-9a-f]{64}$/;

/**
 * The ids of the earlier signed revisions an edited event replaced (`["supersedes", id]`).
 * Replies and sign-ups written by older clients point at a revision id, not at the event's
 * address, so they are looked up under these ids as well as the current one.
 */
export function supersededIds(event: NostrEvent): string[] {
  const ids = event.tags.filter(([name, value]) => name === 'supersedes' && EVENT_ID.test(value ?? '')).map(([, value]) => value);
  return [...new Set(ids)].filter(id => id !== event.id).slice(-MAX_SUPERSEDED);
}

/** Every revision id of an event that is known: the current one, then the ones it replaced. */
export function revisionIds(event: NostrEvent): string[] {
  return [event.id, ...supersededIds(event)];
}
