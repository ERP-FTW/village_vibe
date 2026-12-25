import type { NostrEvent } from '@nostrify/nostrify';
import { EVENT_TYPES, type EnhancedEventInput, type EventType } from '@/hooks/useEvents';
import { eventVisibility, type EventVisibility } from '@/lib/eventVisibility';
import { villagesOf } from '@/lib/contentTags';
import { eventQuestionsOf, type EventQuestion } from '@/lib/eventQuestions';

/** Everything the event form holds. Only `eventInputOf` decides which of it is published. */
export interface EventFormData {
  title: string;
  summary: string;
  description: string;
  place: string;
  image: string;
  /** Local calendar date, `yyyy-MM-dd`. */
  date: string;
  /** Local wall-clock time, `HH:mm`. */
  time: string;
  /** Minutes. */
  duration: string;
  etypes: EventType[];
  visibility: EventVisibility;
  villages: string[];
  invitees: string[];
  /** Sent only in the encrypted invitation, never published. */
  privateDetails: string;
  /** Sent only in the encrypted invitation, never published. */
  exactLocation: string;
  sendDMs: boolean;
  // Type-specific data
  foodSlots: string[];
  dietNotes: string;
  tasks: string[];
  toolsNeeded: string;
  instructors: string[];
  materials: string;
  gameKind: string;
  teamsMode: 'auto' | 'custom';
  occasion: string;
  /** The questions asked with the RSVP. Public; the answers never pass through this form. */
  questions: EventQuestion[];
}

export const EMPTY_EVENT_FORM: EventFormData = {
  title: '',
  summary: '',
  description: '',
  place: '',
  image: '',
  date: '',
  time: '',
  duration: '60',
  etypes: [],
  visibility: 'public',
  villages: [],
  invitees: [],
  privateDetails: '',
  exactLocation: '',
  sendDMs: true,
  foodSlots: [],
  dietNotes: '',
  tasks: [],
  toolsNeeded: '',
  instructors: [],
  materials: '',
  gameKind: '',
  teamsMode: 'auto',
  occasion: '',
  questions: [],
};

const has = (form: EventFormData, ...types: EventType[]) => form.etypes.some(type => types.includes(type));

/** The public details of the selected event types, as the tags they are published in. */
export function typeSpecificDataOf(form: EventFormData): Record<string, string | string[]> {
  const data: Record<string, string | string[]> = {};
  if (has(form, 'potluck')) {
    if (form.foodSlots.length) data.food = [...form.foodSlots];
    if (form.dietNotes.trim()) data.diet_notes = form.dietNotes.trim();
  }
  if (has(form, 'service-day', 'cleanup')) {
    if (form.tasks.length) data.task = [...form.tasks];
    if (form.toolsNeeded.trim()) data.tools_needed = form.toolsNeeded.trim();
  }
  if (has(form, 'workshop', 'skill-swap')) {
    if (form.instructors.length) data.instructors = [...form.instructors];
    if (form.materials.trim()) data.materials = form.materials.trim();
  }
  if (has(form, 'trivia', 'game')) {
    if (form.gameKind.trim()) data.game_kind = form.gameKind.trim();
    data.teams_mode = form.teamsMode;
  }
  if (has(form, 'celebration', 'ritual') && form.occasion.trim()) data.occasion = form.occasion.trim();
  return data;
}

/** The length of the event in seconds (an hour when the field is empty or not a number). */
export function durationSecondsOf(form: EventFormData): number {
  return (parseInt(form.duration) || 60) * 60;
}

/**
 * The one mapping from the form to what an event publishes, for one start time. Every date
 * of a series goes through it with its own `start`; nothing private is read here.
 */
export function eventInputOf(form: EventFormData, tribe: string, invitees: string[], start: number): EnhancedEventInput {
  return {
    tribe,
    title: form.title.trim(),
    summary: form.summary.trim() || undefined,
    content: form.description.trim(),
    start,
    end: start + durationSecondsOf(form),
    place: form.place.trim(),
    image: form.image || undefined,
    etypes: form.etypes,
    visibility: form.visibility,
    villages: form.villages,
    invitees,
    typeSpecificData: typeSpecificDataOf(form),
    questions: form.questions,
  };
}

const pad = (value: number) => String(value).padStart(2, '0');

/**
 * A draft for a new event copied from `source`.
 *
 * Copied: the public listing (title, summary, description, public place, image, time of day,
 * duration, event types and their details, villages, who it is shown to, and the questions
 * asked with the RSVP, which are public; nobody's answers are). Not copied: the
 * date, the identity of the source, invitees, anything sent privately, and whatever other
 * people did with the source (RSVPs, sign-ups, check-ins, comments, promotions). Tags this
 * form does not know are not carried over either.
 */
export function eventToForm(source: NostrEvent): EventFormData {
  const first = (name: string) => source.tags.find(([key]) => key === name)?.[1]?.trim() ?? '';
  const all = (name: string) => [...new Set(source.tags.filter(([key, value]) => key === name && value?.trim()).map(([, value]) => value.trim()))];

  const start = parseInt(first('start'));
  const end = parseInt(first('end'));
  const startDate = Number.isFinite(start) && start > 0 ? new Date(start * 1000) : null;
  const minutes = startDate && Number.isFinite(end) && end > start ? Math.round((end - start) / 60) : 60;

  const known = all('etype').filter((type): type is EventType => (EVENT_TYPES as readonly string[]).includes(type));
  // A plain calendar event (NIP-52) names no type: suggest the most general one.
  const etypes: EventType[] = known.length || source.kind !== 31923 ? known : ['meetup'];
  const image = first('image');

  return {
    ...EMPTY_EVENT_FORM,
    title: first('title'),
    summary: first('summary'),
    description: source.content.slice(0, 2000),
    // Enhanced events name the venue in `place`; calendar events use `location`.
    place: first('place') || first('location'),
    image: /^https?:\/\//i.test(image) ? image : '',
    time: startDate ? `${pad(startDate.getHours())}:${pad(startDate.getMinutes())}` : '',
    duration: String(minutes),
    etypes,
    visibility: eventVisibility(source),
    villages: villagesOf(source.tags),
    foodSlots: all('food'),
    dietNotes: first('diet_notes'),
    tasks: all('task'),
    toolsNeeded: first('tools_needed'),
    instructors: all('instructors'),
    materials: first('materials'),
    gameKind: first('game_kind'),
    teamsMode: first('teams_mode') === 'custom' ? 'custom' : 'auto',
    occasion: first('occasion'),
    questions: eventQuestionsOf(source),
  };
}
