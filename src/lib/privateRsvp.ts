import type { NostrEvent } from '@nostrify/nostrify';
import { coordinateOf } from '@/lib/moderation';
import { formatCalendarDate, localDateTimeIn, localTimeZone, seriesZoneOf } from '@/lib/eventSeries';
import type { RSVPStatus } from '@/lib/rsvp';

/** One answer to an organizer's question, as it goes into the private message. */
export interface PrivateAnswer {
  id: string;
  prompt: string;
  answer: string;
}

export const MAX_PRIVATE_NOTE = 2000;

const STATUS_TEXT: Record<RSVPStatus, string> = {
  accepted: 'Going',
  tentative: 'Maybe',
  declined: "Can't go",
};

/** When the occurrence starts, in the series' own zone if it names one, with the zone. */
export function occurrenceDateOf(event: NostrEvent, viewerZone = localTimeZone()): string {
  const start = Number(event.tags.find(([name]) => name === 'start')?.[1]);
  if (!Number.isFinite(start) || start <= 0) return 'not given';
  const zone = seriesZoneOf(event) ?? viewerZone;
  const { date, time } = localDateTimeIn(zone, start);
  return `${formatCalendarDate(date)}, ${time} (${zone})`;
}

/** Whether there is anything private to send. */
export function hasPrivateContent(note: string, answers: PrivateAnswer[]): boolean {
  return !!note.trim() || answers.some(({ answer }) => answer.trim());
}

/**
 * The one message an attendee sends the organizer with an RSVP: their private note and their
 * answers to the organizer's questions. It is only ever sent encrypted (NIP-17), so everything
 * that says which event and which date it is about is in here and nowhere else.
 */
export function buildPrivateRsvpMessage(input: {
  event: NostrEvent;
  status: RSVPStatus;
  note: string;
  answers?: PrivateAnswer[];
  viewerZone?: string;
}): string {
  const title = input.event.tags.find(([name]) => name === 'title')?.[1] || 'Untitled event';
  const note = input.note.trim().slice(0, MAX_PRIVATE_NOTE);
  const answers = (input.answers ?? []).filter(({ answer }) => answer.trim());
  const lines = [
    `🔒 Private RSVP message: ${title}`,
    `Date: ${occurrenceDateOf(input.event, input.viewerZone)}`,
    `Event: ${coordinateOf(input.event)}`,
    `RSVP: ${STATUS_TEXT[input.status]}`,
  ];
  if (note) lines.push('', 'Private note:', note);
  if (answers.length) {
    lines.push('', 'Answers:');
    for (const { id, prompt, answer } of answers) lines.push(`[${id}] ${prompt}`, `→ ${answer.trim()}`);
  }
  lines.push('', 'Sent with an RSVP in Village Vibe. Only the two of us can read this message.');
  return lines.join('\n');
}

/** Why a private message can or cannot be sent to the organizer right now. */
export type PrivateChannel =
  | { state: 'ready' }
  | { state: 'checking' }
  | { state: 'unsupported' }
  | { state: 'no-inbox' }
  | { state: 'lookup-failed'; error: string };

/** From whether the account can encrypt (NIP-44) and what the organizer's inbox lookup says. */
export function privateChannelOf(
  canEncrypt: boolean, inbox: { data?: string[]; error?: Error | null; isError: boolean },
): PrivateChannel {
  if (!canEncrypt) return { state: 'unsupported' };
  if (inbox.data === undefined) return inbox.isError ? { state: 'lookup-failed', error: inbox.error?.message ?? 'no answer' } : { state: 'checking' };
  return inbox.data.length ? { state: 'ready' } : { state: 'no-inbox' };
}
