import { describe, expect, it } from 'vitest';
import type { NostrEvent } from '@nostrify/nostrify';
import { cancelEvent, changedFields, eventToEditForm, patchEvent } from './eventEdit';
import { MAX_SUPERSEDED, isEventCanceled, localDateTimeIn, seriesDTag, seriesOf, seriesTags, zonedStart } from './eventSeries';

const DETROIT = 'America/Detroit';
const HOST = 'a'.repeat(64);
const GUEST = 'b'.repeat(64);
const NOW = 1_900_000_000;

/** Date `ordinal` of a four-date series, 2 pm Detroit, 90 minutes. */
function record(ordinal: number, date: string, extra: string[][] = []): NostrEvent {
  const start = zonedStart(date, '14:00', DETROIT).timestamp;
  return {
    id: String(ordinal).repeat(64), pubkey: HOST, kind: 36959, created_at: 1_800_000_000, content: 'Bring gloves.', sig: '',
    tags: [
      ['d', seriesDTag('abc123', ordinal)], ['a', `34550:${HOST}:garden`], ['tribe', 'garden'], ['title', 'Garden day'],
      ['start', String(start)], ['place', 'The shed'], ['visibility', 'public'], ['alt', 'Community event for local participation'],
      ['end', String(start + 90 * 60)], ['etype', 'service-day'], ['task', 'Weeding'], ['tools_needed', 'Gloves'],
      ...seriesTags({ token: 'abc123', ordinal, total: 4 }, DETROIT), ...extra,
    ],
  };
}
const tag = (tags: string[][], name: string) => tags.find(([key]) => key === name)?.[1];
const all = (tags: string[][], name: string) => tags.filter(([key]) => key === name).map(([, value]) => value);

function patched(source: NostrEvent, edit: (form: ReturnType<typeof eventToEditForm>) => void, zone = DETROIT) {
  const before = eventToEditForm(source, zone);
  const after = structuredClone(before);
  edit(after);
  const result = patchEvent(source, after, changedFields(before, after), zone, NOW);
  if ('problem' in result) throw new Error(result.problem);
  return result.revision;
}

describe('the form an edit opens with', () => {
  it('shows the date and time in the series zone, wherever the editor is', () => {
    const form = eventToEditForm(record(2, '2027-03-20'), DETROIT);
    expect(form).toMatchObject({ date: '2027-03-20', time: '14:00', duration: '90', title: 'Garden day', tasks: ['Weeding'], sendDMs: false });
    // The same instant read in another zone is another wall-clock time.
    expect(eventToEditForm(record(2, '2027-03-20'), 'Europe/Berlin')).toMatchObject({ date: '2027-03-20', time: '19:00' });
  });

  it('keeps the invitees of an invite-only event', () => {
    const form = eventToEditForm(record(1, '2027-03-13', [['p', GUEST]]), DETROIT);
    expect(form.invitees).toEqual([GUEST]);
    expect(form.privateDetails).toBe('');
  });

  it('reports no change for an untouched form', () => {
    const form = eventToEditForm(record(1, '2027-03-13'), DETROIT);
    expect(changedFields(form, structuredClone(form)).size).toBe(0);
    expect([...changedFields(form, { ...form, title: 'Garden day ', privateDetails: 'x', sendDMs: true })]).toEqual([]);
    expect([...changedFields(form, { ...form, place: 'The gate' })]).toEqual(['place']);
  });
});

describe('rewriting a record', () => {
  it('changes only the edited field and keeps everything else, including tags this app does not know', () => {
    const source = record(3, '2027-03-27', [['sponsor', 'Acme'], ['g', 'dpsb']]);
    const revision = patched(source, form => { form.place = 'The gate'; });
    expect(tag(revision.tags, 'place')).toBe('The gate');
    const untouched = (tags: string[][]) => tags.filter(([name]) => name !== 'place' && name !== 'supersedes');
    expect(untouched(revision.tags)).toEqual(untouched(source.tags));
    expect(revision.kind).toBe(36959);
    expect(revision.content).toBe('Bring gloves.');
    expect(seriesOf({ ...source, tags: revision.tags })).toEqual({ token: 'abc123', ordinal: 3, total: 4 });
    expect(tag(revision.tags, 'start_tzid')).toBe(DETROIT);
    // The replaced revision stays findable for records that point at its id.
    expect(all(revision.tags, 'supersedes')).toEqual([source.id]);
    expect(revision.created_at).toBe(NOW);
  });

  it('is newer than the record it replaces even when the clock is not', () => {
    const source = { ...record(1, '2027-03-13'), created_at: NOW + 50 };
    expect(patched(source, form => { form.title = 'New'; }).created_at).toBe(NOW + 51);
    expect(cancelEvent(source, NOW).created_at).toBe(NOW + 51);
  });

  it('applies a new time to each date on its own day, in the series zone', () => {
    // March 13 is before the clocks change in Detroit, March 20 is after.
    for (const date of ['2027-03-13', '2027-03-20']) {
      const source = record(1, date);
      const revision = patched(source, form => { form.time = '16:30'; });
      const start = Number(tag(revision.tags, 'start'));
      expect(localDateTimeIn(DETROIT, start)).toEqual({ date, time: '16:30' });
      // The length of the event is its own, and is kept.
      expect(Number(tag(revision.tags, 'end')) - start).toBe(90 * 60);
    }
    const winter = Number(tag(patched(record(1, '2027-03-13'), form => { form.time = '16:30'; }).tags, 'start'));
    const summer = Number(tag(patched(record(1, '2027-03-20'), form => { form.time = '16:30'; }).tags, 'start'));
    expect((summer - winter) / 3600).toBe(167);
  });

  it('applies an edit made from another zone at the series\' local time', () => {
    // The form was opened in the series zone (Detroit), whatever zone the browser is in.
    const revision = patched(record(1, '2027-07-10'), form => { form.time = '09:00'; });
    expect(new Date(Number(tag(revision.tags, 'start')) * 1000).toISOString()).toBe('2027-07-10T13:00:00.000Z');
  });

  it('moves one date to another day and keeps its time', () => {
    const revision = patched(record(2, '2027-03-20'), form => { form.date = '2027-03-21'; });
    expect(localDateTimeIn(DETROIT, Number(tag(revision.tags, 'start')))).toEqual({ date: '2027-03-21', time: '14:00' });
  });

  it('changes the length without moving the start', () => {
    const source = record(1, '2027-03-13');
    const revision = patched(source, form => { form.duration = '120'; });
    expect(tag(revision.tags, 'start')).toBe(tag(source.tags, 'start'));
    expect(Number(tag(revision.tags, 'end')) - Number(tag(revision.tags, 'start'))).toBe(120 * 60);
  });

  it('refuses a local time that does not exist on that date', () => {
    const source = record(1, '2027-03-14');
    const before = eventToEditForm(source, DETROIT);
    const result = patchEvent(source, { ...before, time: '02:30' }, new Set(['time']), DETROIT, NOW);
    expect(result).toEqual({ problem: '02:30 does not exist on Sun, Mar 14, 2027 in America/Detroit' });
  });

  it('keeps what one date changed on its own when another field is edited for the series', () => {
    const exception = record(2, '2027-03-20');
    exception.tags = exception.tags.map(entry => (entry[0] === 'title' ? ['title', 'Garden day: compost special'] : entry[0] === 'task' ? ['task', 'Turning compost'] : entry));
    // The series edit is made from date 1, whose form shows the ordinary title and tasks.
    const before = eventToEditForm(record(1, '2027-03-13'), DETROIT);
    const after = { ...before, place: 'The gate' };
    const result = patchEvent(exception, after, changedFields(before, after), DETROIT, NOW);
    if ('problem' in result) throw new Error(result.problem);
    expect(tag(result.revision.tags, 'title')).toBe('Garden day: compost special');
    expect(all(result.revision.tags, 'task')).toEqual(['Turning compost']);
    expect(tag(result.revision.tags, 'place')).toBe('The gate');
  });

  it('rewrites the details of a type that was added or removed', () => {
    const revision = patched(record(1, '2027-03-13'), form => {
      form.etypes = ['potluck'];
      form.foodSlots = ['Salad', 'Bread'];
    });
    expect(all(revision.tags, 'etype')).toEqual(['potluck']);
    expect(all(revision.tags, 'food')).toEqual(['Salad', 'Bread']);
    // The service-day details go with the type they belonged to.
    expect(all(revision.tags, 'task')).toEqual([]);
    expect(tag(revision.tags, 'tools_needed')).toBeUndefined();
  });

  it('rewrites the invitee list with the audience', () => {
    const invited = patched(record(1, '2027-03-13'), form => { form.visibility = 'private'; form.invitees = [GUEST]; });
    expect(tag(invited.tags, 'visibility')).toBe('private');
    expect(all(invited.tags, 'p')).toEqual([GUEST]);
    const opened = patched({ ...record(1, '2027-03-13'), tags: invited.tags }, form => { form.visibility = 'public'; });
    expect(all(opened.tags, 'p')).toEqual([]);
  });

  it('keeps a bounded list of the revisions it replaced', () => {
    let current = record(1, '2027-03-13');
    for (let edit = 0; edit < MAX_SUPERSEDED + 5; edit++) {
      const revision = patched(current, form => { form.title = `Title ${edit}`; });
      current = { ...current, id: (edit + 16).toString(16).padStart(64, 'c'), tags: revision.tags, created_at: revision.created_at };
    }
    const kept = all(current.tags, 'supersedes');
    expect(kept).toHaveLength(MAX_SUPERSEDED);
    // The oldest ids are the ones dropped.
    expect(kept).not.toContain('1'.repeat(64));
  });
});

describe('canceling a record', () => {
  it('marks it canceled at the same address and keeps everything else', () => {
    const source = record(2, '2027-03-20', [['sponsor', 'Acme']]);
    const revision = cancelEvent(source, NOW);
    expect(isEventCanceled({ ...source, tags: revision.tags })).toBe(true);
    expect(revision.tags.filter(([name]) => name !== 'status' && name !== 'supersedes')).toEqual(source.tags);
    expect(revision.content).toBe(source.content);
    expect(all(revision.tags, 'supersedes')).toEqual([source.id]);
    // Canceling twice leaves one status.
    expect(all(cancelEvent({ ...source, tags: revision.tags }, NOW).tags, 'status')).toEqual(['canceled']);
  });
});
