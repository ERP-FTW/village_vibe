import type { NostrEvent } from '@nostrify/nostrify';

export type RSVPStatus = 'accepted' | 'tentative' | 'declined';

/**
 * Informal RSVP intent from a discussion reply.
 *
 * Negative and tentative phrases are checked before positive ones, so "not going" or
 * "not sure I'm coming" are not read as "going". Positive idioms that contain negative
 * words ("can't wait", "wouldn't miss it") are recognised first.
 */
export function detectRSVPStatus(content: string): RSVPStatus | null {
  const text = ` ${content.toLowerCase().replace(/[’`]/g, "'").replace(/\s+/g, ' ').trim()} `;
  const has = (pattern: RegExp) => pattern.test(text);

  if (has(/\b(can'?t wait|cannot wait|wouldn'?t miss|won'?t miss|not missing)\b/)) return 'accepted';
  if (has(/\b(not going|not coming|not attending|can'?t (make|come|go|attend|join)|cannot (make|come|attend)|won'?t (make|be|come|attend)|unable to|decline|have to miss|gonna miss|will miss|count me out|no can do)\b/)
    || /❌|👎/.test(text)
    || has(/^ no\b(?! (problem|worries|doubt))/)) return 'declined';
  if (has(/\b(maybe|might|tentative|possibly|not sure|unsure|will try|hope to|probably)\b/) || /🤔/.test(text)) return 'tentative';
  if (has(/\b(yes|yep|yeah|going|i'?m in|count me in|attending|i'?ll be there|will attend|coming|see you there|accept)\b/)
    || /👍|✅|🙋/.test(text)) return 'accepted';
  return null;
}

/** The answer an RSVP gives, or undefined when it carries none this app understands. */
export function rsvpStatusOf(rsvp: NostrEvent | null | undefined): RSVPStatus | undefined {
  const status = rsvp?.tags.find(([name]) => name === 'status')?.[1];
  return status === 'accepted' || status === 'tentative' || status === 'declined' ? status : undefined;
}

/**
 * Whether `candidate` replaces `current`: it is newer, or at the same second it has the
 * lower event id. The tie-break is the one relays use for replaceable events, so every
 * reader settles on the same RSVP whatever order the events arrive in.
 */
export function isNewerRSVP(candidate: NostrEvent, current: NostrEvent | null | undefined): boolean {
  return !current
    || candidate.created_at > current.created_at
    || (candidate.created_at === current.created_at && candidate.id < current.id);
}

/**
 * The latest RSVP per person. NIP-52 RSVPs are addressable per author and d tag, so one
 * person can have several (different clients pick different d tags). RSVPs published by
 * a host on someone else's behalf are ignored: an RSVP only speaks for its signer. People
 * are told apart by key alone, never by name.
 */
export function latestRSVPs(rsvps: NostrEvent[]): NostrEvent[] {
  const latest = new Map<string, NostrEvent>();
  for (const rsvp of rsvps) {
    if (rsvp.tags.some(([name]) => name === 'created_by_host')) continue;
    if (isNewerRSVP(rsvp, latest.get(rsvp.pubkey))) latest.set(rsvp.pubkey, rsvp);
  }
  return [...latest.values()];
}

/**
 * The timestamp for a new RSVP that replaces `previous`. Timestamps are whole seconds, so
 * an edit made within the same second as the answer it changes is dated one second later:
 * otherwise relays and readers could keep either one.
 */
export function nextRSVPTimestamp(previous: NostrEvent | null | undefined, now = Math.floor(Date.now() / 1000)): number {
  return previous ? Math.max(now, previous.created_at + 1) : now;
}
