import type { NostrEvent } from '@nostrify/nostrify';
import type { EventType } from '@/hooks/useEvents';
import { withVillageTags } from '@/lib/contentTags';
import { durationSecondsOf, eventToForm, typeSpecificDataOf, type EventFormData } from '@/lib/eventForm';
import { questionTags } from '@/lib/eventQuestions';
import {
  CANCELED_STATUS, MAX_SUPERSEDED, formatCalendarDate, localDateTimeIn, supersededIds, zonedStart,
} from '@/lib/eventSeries';

export type EventField = keyof EventFormData;

/** The unsigned replacement for a record, at the same address. */
export interface EventRevision {
  kind: number;
  content: string;
  tags: string[][];
  created_at: number;
}

const firstTag = (event: NostrEvent, name: string) => event.tags.find(([key]) => key === name)?.[1] ?? '';

/**
 * The form for editing `event`: what it publishes now, with its date and time read in
 * `zone` and its invitees kept. Nothing private is known about an event, so the fields that
 * are only ever sent by direct message stay empty, and no message is sent from an edit.
 */
export function eventToEditForm(event: NostrEvent, zone: string): EventFormData {
  const start = Number(firstTag(event, 'start'));
  const local = start > 0 ? localDateTimeIn(zone, start) : { date: '', time: '' };
  const invitees = [...new Set(event.tags.filter(([name, value]) => name === 'p' && /^[0-9a-f]{64}$/.test(value ?? '')).map(([, value]) => value))];
  return { ...eventToForm(event), date: local.date, time: local.time, invitees, sendDMs: false };
}

/** The public fields an edit can change. Private text and the "send messages" box are not among them. */
const EDITABLE: EventField[] = [
  'title', 'summary', 'description', 'place', 'image', 'date', 'time', 'duration', 'etypes', 'visibility', 'villages',
  'invitees', 'foodSlots', 'dietNotes', 'tasks', 'toolsNeeded', 'instructors', 'materials', 'gameKind', 'teamsMode', 'occasion',
  'questions',
];

const normalized = (value: unknown) => JSON.stringify(typeof value === 'string' ? value.trim() : value);

/** Which fields differ between the form as it was opened and as it was submitted. */
export function changedFields(before: EventFormData, after: EventFormData): Set<EventField> {
  return new Set(EDITABLE.filter(field => normalized(before[field]) !== normalized(after[field])));
}

/** The type-specific tags, by the event types that own them. */
const TYPE_TAGS: Array<{ types: EventType[]; fields: Array<{ field: EventField; tag: string }> }> = [
  { types: ['potluck'], fields: [{ field: 'foodSlots', tag: 'food' }, { field: 'dietNotes', tag: 'diet_notes' }] },
  { types: ['service-day', 'cleanup'], fields: [{ field: 'tasks', tag: 'task' }, { field: 'toolsNeeded', tag: 'tools_needed' }] },
  { types: ['workshop', 'skill-swap'], fields: [{ field: 'instructors', tag: 'instructors' }, { field: 'materials', tag: 'materials' }] },
  { types: ['trivia', 'game'], fields: [{ field: 'gameKind', tag: 'game_kind' }, { field: 'teamsMode', tag: 'teams_mode' }] },
  { types: ['celebration', 'ritual'], fields: [{ field: 'occasion', tag: 'occasion' }] },
];

/** Tags with the record's id added to the revisions it replaces (bounded, oldest dropped). */
function withSuperseded(record: NostrEvent, tags: string[][]): string[][] {
  const ids = [...supersededIds(record), record.id].slice(-MAX_SUPERSEDED);
  return [...tags.filter(([name]) => name !== 'supersedes'), ...ids.map(id => ['supersedes', id])];
}

/** A replacement is always newer than the record it replaces, even within the same second. */
const newerThan = (record: NostrEvent, now: number) => Math.max(now, record.created_at + 1);

/**
 * `record` with only the `changed` fields rewritten from `form`.
 *
 * Everything else is kept as the record has it: its kind and `d` value (so its address), its
 * tribe, its place in a series, tags this app does not know, and the fields that were not
 * edited, which is how a date that was changed on its own keeps its differences when the
 * whole series is edited. A changed time is applied to the record's own calendar date in
 * `zone`, never as one instant for every date. Returns `problem` instead when the result
 * would not be a real local time.
 */
export function patchEvent(
  record: NostrEvent, form: EventFormData, changed: ReadonlySet<EventField>, zone: string, now = Math.floor(Date.now() / 1000),
): { revision: EventRevision } | { problem: string } {
  let tags = record.tags.map(tag => [...tag]);

  /** Put `replacement` where the first `name` tag is (or at the end), removing the others. */
  const setTags = (name: string, replacement: string[][]) => {
    const at = tags.findIndex(([key]) => key === name);
    const rest = tags.filter(([key]) => key !== name);
    const index = at < 0 ? rest.length : tags.slice(0, at).filter(([key]) => key !== name).length;
    tags = [...rest.slice(0, index), ...replacement, ...rest.slice(index)];
  };
  const setAll = (name: string, values: string[]) => setTags(name, values.map(value => [name, value]));
  const setOne = (name: string, value: string | undefined) => setAll(name, value ? [value] : []);

  if (changed.has('title')) setOne('title', form.title.trim());
  if (changed.has('summary')) setOne('summary', form.summary.trim() || undefined);
  if (changed.has('place')) setOne('place', form.place.trim());
  if (changed.has('image')) setOne('image', form.image || undefined);

  const oldStart = Number(firstTag(record, 'start'));
  const oldEnd = Number(firstTag(record, 'end'));
  let start = oldStart;
  if (changed.has('date') || changed.has('time')) {
    const local = localDateTimeIn(zone, oldStart);
    const date = changed.has('date') ? form.date : local.date;
    const time = changed.has('time') ? form.time : local.time;
    const next = zonedStart(date, time, zone);
    if (next.shifted) return { problem: `${time} does not exist on ${formatCalendarDate(date)} in ${zone}` };
    start = next.timestamp;
    setOne('start', String(start));
  }
  const length = changed.has('duration') ? durationSecondsOf(form) : oldEnd > oldStart ? oldEnd - oldStart : 0;
  if (length && (start !== oldStart || changed.has('duration'))) setOne('end', String(start + length));

  const recordTypes = record.tags.filter(([name]) => name === 'etype').map(([, type]) => type);
  if (changed.has('etypes')) setAll('etype', form.etypes);
  const details = typeSpecificDataOf(form);
  for (const { types, fields } of TYPE_TAGS) {
    const was = types.some(type => recordTypes.includes(type));
    const is = types.some(type => form.etypes.includes(type));
    for (const { field, tag } of fields) {
      if (!changed.has(field) && !(changed.has('etypes') && was !== is)) continue;
      const value = details[tag];
      setAll(tag, value === undefined ? [] : Array.isArray(value) ? value : [value]);
    }
  }

  if (changed.has('visibility')) setOne('visibility', form.visibility);
  if (changed.has('visibility') || changed.has('invitees')) setAll('p', form.visibility === 'private' ? form.invitees : []);
  if (changed.has('villages')) tags = withVillageTags(tags, form.villages);
  if (changed.has('questions')) setTags('question', questionTags(form.questions));

  return {
    revision: {
      kind: record.kind,
      content: changed.has('description') ? form.description.trim() : record.content,
      tags: withSuperseded(record, tags),
      created_at: newerThan(record, now),
    },
  };
}

/**
 * `record` marked canceled: the same event at the same address with `["status", "canceled"]`.
 * Nothing is deleted, so the listing, its RSVPs and its discussion stay readable.
 */
export function cancelEvent(record: NostrEvent, now = Math.floor(Date.now() / 1000)): EventRevision {
  const tags = [...record.tags.filter(([name]) => name !== 'status').map(tag => [...tag]), ['status', CANCELED_STATUS]];
  return { kind: record.kind, content: record.content, tags: withSuperseded(record, tags), created_at: newerThan(record, now) };
}
