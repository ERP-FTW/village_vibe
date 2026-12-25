import { describe, expect, it } from 'vitest';
import type { NostrEvent } from '@nostrify/nostrify';
import {
  MAX_SERIES_DATES, describeRepeat, isEventCanceled, localDateTimeIn, planDates, proposeDates, revisionIds,
  seriesDTag, seriesDTags, seriesMembers, seriesOf, seriesTags, seriesZoneOf, supersededIds, zonedStart, newSeriesToken,
} from './eventSeries';

const DETROIT = 'America/Detroit';
const HOUR = 3600;

describe('proposing the dates of a series', () => {
  it('finds the second Saturday of each month, January to June 2027', () => {
    const expected = ['2027-01-09', '2027-02-13', '2027-03-13', '2027-04-10', '2027-05-08', '2027-06-12'];
    expect(proposeDates('monthly-weekday', '2027-01-09', { type: 'count', count: 6 }).dates).toEqual(expected);
    // The last day is inclusive.
    expect(proposeDates('monthly-weekday', '2027-01-09', { type: 'until', until: '2027-06-12' }).dates).toEqual(expected);
    expect(proposeDates('monthly-weekday', '2027-01-09', { type: 'until', until: '2027-06-11' }).dates).toEqual(expected.slice(0, 5));
    expect(describeRepeat('monthly-weekday', '2027-01-09')).toBe('Monthly on the second Saturday');
  });

  it('keeps 2 pm local time in Detroit for all six, across the clock change', () => {
    const { dates } = proposeDates('monthly-weekday', '2027-01-09', { type: 'count', count: 6 });
    const planned = planDates(dates, [], '14:00', DETROIT);
    expect(planned.map(({ start }) => localDateTimeIn(DETROIT, start))).toEqual(dates.map(date => ({ date, time: '14:00' })));
    expect(planned.every(({ shifted }) => !shifted)).toBe(true);
    // Standard time in winter (UTC-5), daylight time from March (UTC-4).
    expect(new Date(planned[0].start * 1000).toISOString()).toBe('2027-01-09T19:00:00.000Z');
    expect(new Date(planned[3].start * 1000).toISOString()).toBe('2027-04-10T18:00:00.000Z');
  });

  it('keeps the local hour over both Detroit clock changes: 167 and 169 hours apart', () => {
    const spring = planDates(proposeDates('weekly', '2027-03-13', { type: 'count', count: 2 }).dates, [], '14:00', DETROIT);
    expect(spring.map(({ date }) => date)).toEqual(['2027-03-13', '2027-03-20']);
    expect((spring[1].start - spring[0].start) / HOUR).toBe(167);

    const autumn = planDates(proposeDates('weekly', '2027-11-06', { type: 'count', count: 2 }).dates, [], '14:00', DETROIT);
    expect(autumn.map(({ date }) => date)).toEqual(['2027-11-06', '2027-11-13']);
    expect((autumn[1].start - autumn[0].start) / HOUR).toBe(169);
  });

  it('steps by one or two weeks from the first date', () => {
    expect(proposeDates('weekly', '2028-02-22', { type: 'count', count: 3 }).dates).toEqual(['2028-02-22', '2028-02-29', '2028-03-07']);
    expect(proposeDates('biweekly', '2027-12-20', { type: 'until', until: '2028-01-31' }).dates).toEqual(['2027-12-20', '2028-01-03', '2028-01-17', '2028-01-31']);
  });

  it('returns to the 31st after a month without one', () => {
    const plan = proposeDates('monthly-date', '2027-01-31', { type: 'count', count: 4 });
    expect(plan.dates).toEqual(['2027-01-31', '2027-03-31', '2027-05-31', '2027-07-31']);
    expect(plan.gaps).toEqual(['February 2027 has no 31st', 'April 2027 has no 31st', 'June 2027 has no 31st']);
  });

  it('keeps a leap-day series on the 29th and skips the February that has none', () => {
    const plan = proposeDates('monthly-date', '2028-02-29', { type: 'count', count: 13 });
    expect(plan.dates.slice(0, 3)).toEqual(['2028-02-29', '2028-03-29', '2028-04-29']);
    expect(plan.dates).not.toContain('2029-02-28');
    expect(plan.dates.slice(-2)).toEqual(['2029-01-29', '2029-03-29']);
    expect(plan.gaps).toEqual(['February 2029 has no 29th']);
  });

  it('skips the months that have no fifth weekday', () => {
    const plan = proposeDates('monthly-weekday', '2027-01-29', { type: 'count', count: 4 });
    expect(plan.dates).toEqual(['2027-01-29', '2027-04-30', '2027-07-30', '2027-10-29']);
    expect(plan.gaps).toContain('February 2027 has no fifth Friday');
  });

  it('lists each custom date once, in order, and drops what is not a date', () => {
    const plan = proposeDates('custom', '2027-05-01', null, ['2027-04-03', '2027-05-01', '2027-04-03', '2027-02-30', 'soon', '2027-06-05']);
    expect(plan.dates).toEqual(['2027-04-03', '2027-05-01', '2027-06-05']);
  });

  it('leaves out the dates the organizer skips', () => {
    const { dates } = proposeDates('weekly', '2027-01-05', { type: 'count', count: 4 });
    expect(planDates(dates, ['2027-01-12'], '09:00', DETROIT).map(({ date }) => date)).toEqual(['2027-01-05', '2027-01-19', '2027-01-26']);
  });

  it('asks for an end, and rejects a plan beyond the bound', () => {
    expect(proposeDates('weekly', '2027-01-05', null).problem).toMatch(/how many dates/);
    expect(proposeDates('weekly', '2027-01-05', { type: 'count', count: 0 }).problem).toBeTruthy();
    expect(proposeDates('weekly', '2027-01-05', { type: 'until', until: '2027-01-01' }).problem).toBeTruthy();
    expect(proposeDates('weekly', '', { type: 'count', count: 3 }).problem).toBeTruthy();

    const atBound = proposeDates('weekly', '2027-01-05', { type: 'count', count: MAX_SERIES_DATES });
    expect(atBound.tooMany).toBe(false);
    expect(atBound.dates).toHaveLength(MAX_SERIES_DATES);
    for (const plan of [
      proposeDates('weekly', '2027-01-05', { type: 'count', count: MAX_SERIES_DATES + 1 }),
      proposeDates('weekly', '2027-01-05', { type: 'until', until: '2029-01-05' }),
      proposeDates('custom', '2027-01-01', null, Array.from({ length: MAX_SERIES_DATES }, (_, index) => `2028-01-${String(index + 1).padStart(2, '0')}`)),
    ]) {
      expect(plan.tooMany).toBe(true);
      expect(plan.dates.length).toBeLessThanOrEqual(MAX_SERIES_DATES);
    }
  });
});

describe('local time in a named zone', () => {
  it('flags the hour that does not exist when clocks go forward', () => {
    const skipped = zonedStart('2027-03-14', '02:30', DETROIT);
    expect(skipped.shifted).toBe(true);
    expect(localDateTimeIn(DETROIT, skipped.timestamp)).toEqual({ date: '2027-03-14', time: '03:30' });
    expect(zonedStart('2027-03-14', '03:00', DETROIT).shifted).toBe(false);
  });

  it('takes the first of the two times when clocks go back', () => {
    const twice = zonedStart('2027-11-07', '01:30', DETROIT);
    expect(twice.shifted).toBe(false);
    expect(new Date(twice.timestamp * 1000).toISOString()).toBe('2027-11-07T05:30:00.000Z');
  });

  it('round-trips in zones with other offsets and half-hour changes', () => {
    for (const zone of ['Europe/Berlin', 'Asia/Kolkata', 'Australia/Lord_Howe', 'Pacific/Auckland', 'UTC']) {
      for (const date of ['2027-01-15', '2027-07-15', '2027-10-03']) {
        const { timestamp, shifted } = zonedStart(date, '18:45', zone);
        expect(shifted).toBe(false);
        expect(localDateTimeIn(zone, timestamp)).toEqual({ date, time: '18:45' });
      }
    }
  });
});

const HOST = 'a'.repeat(64);
const OTHER = 'b'.repeat(64);
const TRIBE = `34550:${HOST}:garden`;
let counter = 0;
function occurrence(token: string, ordinal: number, total: number, overrides: Partial<NostrEvent> & { extra?: string[][]; start?: number; tribe?: string } = {}): NostrEvent {
  const { extra = [], start = 1_800_000_000 + ordinal * 604_800, tribe = TRIBE, ...rest } = overrides;
  counter += 1;
  return {
    id: counter.toString(16).padStart(64, '0'), pubkey: HOST, kind: 36959, created_at: 1_700_000_000, content: '', sig: '',
    tags: [['d', seriesDTag(token, ordinal)], ['a', tribe], ['title', 'Class'], ['start', String(start)], ...seriesTags({ token, ordinal, total }, DETROIT), ...extra],
    ...rest,
  };
}

describe('the tags that link the dates', () => {
  it('derives colon-free addresses from the token and ordinal', () => {
    const token = newSeriesToken();
    expect(token).toMatch(/^[0-9a-f]{12}$/);
    expect(newSeriesToken()).not.toBe(token);
    expect(seriesDTag('abc123', 7)).toBe('vv-abc123-007');
    expect(seriesDTags({ token: 'abc123', ordinal: 1, total: 3 })).toEqual(['vv-abc123-001', 'vv-abc123-002', 'vv-abc123-003']);
    expect(seriesDTags({ token, ordinal: 1, total: MAX_SERIES_DATES }).join('')).not.toContain(':');
  });

  it('reads well-formed, bounded metadata only', () => {
    const good = occurrence('abc123', 3, 6);
    expect(seriesOf(good)).toEqual({ token: 'abc123', ordinal: 3, total: 6 });
    expect(seriesZoneOf(good)).toBe(DETROIT);
    const withSeries = (series: string[], d = 'vv-abc123-003'): NostrEvent => ({ ...good, tags: [['d', d], series] });
    expect(seriesOf(withSeries(['series', 'abc123', '7', '6']))).toBeNull();
    expect(seriesOf(withSeries(['series', 'abc123', '0', '6']))).toBeNull();
    expect(seriesOf(withSeries(['series', 'abc123', '3', String(MAX_SERIES_DATES + 1)]))).toBeNull();
    expect(seriesOf(withSeries(['series', 'abc123', '3', '1']))).toBeNull();
    expect(seriesOf(withSeries(['series', 'abc:123', '3', '6']))).toBeNull();
    expect(seriesOf(withSeries(['series', 'abc123', '3']))).toBeNull();
    expect(seriesOf(withSeries(['series', 'abc123', '3.5', '6']))).toBeNull();
    // The address must be the one the metadata implies.
    expect(seriesOf(withSeries(['series', 'abc123', '3', '6'], 'event-1-xyz'))).toBeNull();
    expect(seriesOf(withSeries(['series', 'abc123', '3', '6'], 'vv-abc123-004'))).toBeNull();
    expect(seriesOf({ ...good, kind: 31923 })).toBeNull();
    expect(seriesZoneOf({ ...good, tags: [['start_tzid', 'Mars/Olympus']] })).toBeNull();
  });

  it('accepts the author\'s dates and rejects a same-token event from another author', () => {
    const source = occurrence('abc123', 1, 4);
    const second = occurrence('abc123', 2, 4);
    const impostor = occurrence('abc123', 3, 4, { pubkey: OTHER });
    const otherTribe = occurrence('abc123', 4, 4, { tribe: `34550:${OTHER}:garden` });
    const result = seriesMembers(source, [second, impostor, otherTribe, source]);
    expect(result.members.map(({ ordinal }) => ordinal)).toEqual([1, 2]);
    expect(result.members.every(({ event }) => event.pubkey === HOST)).toBe(true);
    expect(result.missing).toEqual([3]);
    expect(result.conflicting).toEqual([4]);
  });

  it('keeps the newest record of each address and orders the dates by start', () => {
    const source = occurrence('abc123', 1, 3, { start: 1_800_000_900 });
    const stale = occurrence('abc123', 2, 3, { start: 1_800_000_500, created_at: 1_700_000_000 });
    const edited = occurrence('abc123', 2, 3, { start: 1_800_000_100, created_at: 1_700_000_500 });
    const third = occurrence('abc123', 3, 3, { start: 1_800_000_300 });
    const result = seriesMembers(source, [source, stale, edited, third, edited]);
    expect(result.members.map(({ event }) => event.id)).toEqual([edited.id, third.id, source.id]);
    expect(result.missing).toEqual([]);
  });

  it('treats a date whose total disagrees, or that fails validation, as conflicting', () => {
    const source = occurrence('abc123', 1, 3);
    const otherTotal = occurrence('abc123', 2, 5);
    const invalid = occurrence('abc123', 3, 3);
    const result = seriesMembers(source, [source, otherTotal, invalid], event => event.id !== invalid.id);
    expect(result.members.map(({ ordinal }) => ordinal)).toEqual([1]);
    expect(result.conflicting).toEqual([2, 3]);
  });
});

describe('cancellation and earlier revisions', () => {
  it('reads the canceled status in either spelling', () => {
    const event = occurrence('abc123', 1, 2);
    expect(isEventCanceled(event)).toBe(false);
    expect(isEventCanceled({ ...event, tags: [...event.tags, ['status', 'canceled']] })).toBe(true);
    expect(isEventCanceled({ ...event, tags: [...event.tags, ['status', 'Cancelled']] })).toBe(true);
    expect(isEventCanceled({ ...event, tags: [...event.tags, ['status', 'confirmed']] })).toBe(false);
  });

  it('lists the revisions an edited event replaced', () => {
    const event = occurrence('abc123', 1, 2);
    const first = '1'.repeat(64);
    const second = '2'.repeat(64);
    const edited = { ...event, tags: [...event.tags, ['supersedes', first], ['supersedes', second], ['supersedes', 'not-an-id'], ['supersedes', first]] };
    expect(supersededIds(edited)).toEqual([first, second]);
    expect(revisionIds(edited)).toEqual([event.id, first, second]);
    expect(supersededIds(event)).toEqual([]);
  });
});
