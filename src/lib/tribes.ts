import type { NostrEvent } from '@nostrify/nostrify';

/**
 * Tribe definitions are NIP-72 community events (kind 34550). Members are `p` tags
 * whose fourth element is a role. Only the creator's key can replace the definition,
 * so every membership or settings change must be signed by `tribe.pubkey`.
 */
export const TRIBE_KIND = 34550;

/** Relays reject very large author lists; tribes beyond this size need tag-based queries. */
export const MAX_FEED_AUTHORS = 500;

export type TribeRole = 'admin' | 'moderator' | 'event_creator' | 'member';

const ROLE_RANK: Record<TribeRole, number> = { admin: 4, moderator: 3, event_creator: 2, member: 1 };

function asRole(value: string | undefined): TribeRole {
  return value && value in ROLE_RANK ? value as TribeRole : 'member';
}

export function tribeDTag(tribe: NostrEvent): string {
  return tribe.tags.find(([name]) => name === 'd')?.[1] ?? '';
}

export function tribeIdOf(tribe: NostrEvent): string {
  return `${tribe.pubkey}:${tribeDTag(tribe)}`;
}

/** Highest role per member pubkey. The creator is always an admin. */
export function tribeMembers(tribe: NostrEvent): Map<string, TribeRole> {
  const members = new Map<string, TribeRole>();
  for (const [name, pubkey, , role] of tribe.tags) {
    if (name !== 'p' || !pubkey) continue;
    const next = asRole(role);
    const current = members.get(pubkey);
    if (!current || ROLE_RANK[next] > ROLE_RANK[current]) members.set(pubkey, next);
  }
  members.set(tribe.pubkey, 'admin');
  return members;
}

export function tribeRoleOf(tribe: NostrEvent, pubkey: string | undefined): TribeRole | undefined {
  return pubkey ? tribeMembers(tribe).get(pubkey) : undefined;
}

export function isTribeCreator(tribe: NostrEvent, pubkey: string | undefined): boolean {
  return !!pubkey && pubkey === tribe.pubkey;
}

export function isTribeModerator(tribe: NostrEvent, pubkey: string | undefined): boolean {
  const role = tribeRoleOf(tribe, pubkey);
  return role === 'admin' || role === 'moderator';
}

/**
 * How a person's standing in a tribe is named to them, or undefined for a non-member.
 * The creator is named apart from other admins: only the creator's key can change the
 * definition (edit it, or approve and remove members).
 */
export function tribeRoleLabel(tribe: NostrEvent, pubkey: string | undefined): string | undefined {
  if (isTribeCreator(tribe, pubkey)) return 'Creator';
  switch (tribeRoleOf(tribe, pubkey)) {
    case 'admin': return 'Admin';
    case 'moderator': return 'Moderator';
    case 'event_creator': return 'Event creator';
    case 'member': return 'Member';
    default: return undefined;
  }
}

export function canCreateTribeEvents(tribe: NostrEvent, pubkey: string | undefined): boolean {
  const role = tribeRoleOf(tribe, pubkey);
  return role === 'admin' || role === 'moderator' || role === 'event_creator';
}

/** Pubkeys whose events count as tribe events. */
export function tribeEventAuthors(tribe: NostrEvent): string[] {
  return [...tribeMembers(tribe)]
    .filter(([, role]) => role !== 'member')
    .map(([pubkey]) => pubkey);
}

/** Pubkeys whose stories and services count as tribe content. */
export function tribeMemberAuthors(tribe: NostrEvent): string[] {
  return [...tribeMembers(tribe).keys()];
}

/** Pubkeys allowed to moderate the tribe (creator, admins, moderators). */
export function tribeModerators(tribe: NostrEvent): string[] {
  return [...tribeMembers(tribe)]
    .filter(([, role]) => role === 'admin' || role === 'moderator')
    .map(([pubkey]) => pubkey);
}

/**
 * Return `tags` with exactly one `p` tag for `pubkey` carrying `role`, or none when
 * `role` is null. Other tags keep their order.
 */
export function withMemberRole(tags: string[][], pubkey: string, role: TribeRole | null): string[][] {
  const relayHint = tags.find(([name, value]) => name === 'p' && value === pubkey)?.[2] ?? '';
  const rest = tags.filter(([name, value]) => !(name === 'p' && value === pubkey));
  return role ? [...rest, ['p', pubkey, relayHint, role]] : rest;
}

/** Collapse duplicate member `p` tags, keeping each member's highest role. */
export function dedupeMemberTags(tags: string[][]): string[][] {
  const best = new Map<string, string[]>();
  const others: string[][] = [];
  for (const tag of tags) {
    if (tag[0] !== 'p' || !tag[1]) {
      others.push(tag);
      continue;
    }
    const current = best.get(tag[1]);
    if (!current || ROLE_RANK[asRole(tag[3])] > ROLE_RANK[asRole(current[3])]) best.set(tag[1], tag);
  }
  return [...others, ...best.values()];
}

/** Replace (or add) single-valued tags such as `name` or `d`, removing any duplicates. */
export function withSingleTags(tags: string[][], updates: Record<string, string | null>): string[][] {
  const rest = tags.filter(([name]) => !(name in updates));
  const added = Object.entries(updates)
    .filter((entry): entry is [string, string] => entry[1] !== null)
    .map(([name, value]) => [name, value]);
  return [...rest, ...added];
}

/**
 * Tags for a new tribe definition. Every tag is public on Nostr. `listed: false` writes the
 * legacy `private` flag, which only keeps the tribe out of Village Vibe's discovery lists;
 * `open`/`closed` is informational, since joining always goes through an approved request.
 */
export function newTribeTags(input: {
  dTag: string;
  creator: string;
  name: string;
  description?: string;
  location?: string;
  image?: string;
  listed: boolean;
  open: boolean;
}): string[][] {
  const tags: string[][] = [
    ['d', input.dTag],
    ['name', input.name],
    ['t', 'tribe'], // Tag for tribe discovery
  ];
  if (input.description) tags.push(['description', input.description]);
  if (input.location) tags.push(['location', input.location]);
  if (input.image) tags.push(['image', input.image]);
  tags.push(['p', input.creator, '', 'admin']);
  tags.push([input.listed ? 'public' : 'private']);
  tags.push([input.open ? 'open' : 'closed']);
  return tags;
}

export const JOIN_REQUEST_KIND = 9021;
export const JOIN_REJECTION_KIND = 9022;

function groupTag(event: NostrEvent): string | undefined {
  return event.tags.find(([name]) => name === 'h')?.[1];
}

/** Newer first; the lower id wins a tie, so every reader picks the same event. */
function isNewer(candidate: NostrEvent, current: NostrEvent | undefined): boolean {
  return !current
    || candidate.created_at > current.created_at
    || (candidate.created_at === current.created_at && candidate.id < current.id);
}

/**
 * Rejections of join requests that count for `tribe`: kind 9022 events for this tribe that
 * one of its current moderators signed. Anyone can publish a 9022, so the rest are ignored.
 * Returns the newest one per rejected pubkey.
 */
export function authorizedRejections(tribe: NostrEvent, events: NostrEvent[]): Map<string, NostrEvent> {
  const tribeId = tribeIdOf(tribe);
  const moderators = new Set(tribeModerators(tribe));
  const rejections = new Map<string, NostrEvent>();
  for (const event of events) {
    if (event.kind !== JOIN_REJECTION_KIND || groupTag(event) !== tribeId || !moderators.has(event.pubkey)) continue;
    const rejected = event.tags.find(([name]) => name === 'p')?.[1];
    if (rejected && isNewer(event, rejections.get(rejected))) rejections.set(rejected, event);
  }
  return rejections;
}

/** A person whose join request a moderator rejected and who is not a member now. */
export interface RejectedApplicant {
  pubkey: string;
  rejection: NostrEvent;
  /** Their latest join request, when the relays still returned it. */
  request?: NostrEvent;
}

/**
 * The join requests of a tribe, sorted for its admin panel from the kind 9021 and 9022
 * events read for it and the tribe definition as it is now:
 * - `pending`: the latest request of each person who is not a member and was not rejected;
 * - `rejected`: people with an authorized rejection who are not members. `self` (the
 *   viewer) is left out: nobody approves themselves.
 * Current membership always wins: a member appears in neither list.
 */
export function joinRequestQueue(tribe: NostrEvent, events: NostrEvent[], self?: string): {
  pending: NostrEvent[];
  rejected: RejectedApplicant[];
} {
  const tribeId = tribeIdOf(tribe);
  const members = tribeMembers(tribe);
  const rejections = authorizedRejections(tribe, events);

  const requests = new Map<string, NostrEvent>();
  for (const event of events) {
    if (event.kind !== JOIN_REQUEST_KIND || groupTag(event) !== tribeId) continue;
    if (isNewer(event, requests.get(event.pubkey))) requests.set(event.pubkey, event);
  }

  const pending = [...requests.values()]
    .filter(request => !members.has(request.pubkey) && !rejections.has(request.pubkey))
    .sort((a, b) => b.created_at - a.created_at);
  const rejected = [...rejections]
    .filter(([pubkey]) => !members.has(pubkey) && pubkey !== self)
    .map(([pubkey, rejection]) => ({ pubkey, rejection, request: requests.get(pubkey) }))
    .sort((a, b) => b.rejection.created_at - a.rejection.created_at);
  return { pending, rejected };
}

/** Where one person's request to join a tribe stands. Members are `none`: they need none. */
export type TribeRequestStatus = 'none' | 'pending' | 'rejected';

/**
 * The status of `pubkey`'s join request for each of `tribes`, from that person's own
 * requests and the rejections naming them. Membership outranks an old request or
 * rejection; an authorized rejection outranks a request.
 */
export function tribeRequestStatuses(tribes: NostrEvent[], events: NostrEvent[], pubkey: string): Map<string, TribeRequestStatus> {
  const statuses = new Map<string, TribeRequestStatus>();
  for (const tribe of tribes) {
    const tribeId = tribeIdOf(tribe);
    if (tribeRoleOf(tribe, pubkey)) {
      statuses.set(tribeId, 'none');
    } else if (authorizedRejections(tribe, events).has(pubkey)) {
      statuses.set(tribeId, 'rejected');
    } else if (events.some(event => event.kind === JOIN_REQUEST_KIND && event.pubkey === pubkey && groupTag(event) === tribeId)) {
      statuses.set(tribeId, 'pending');
    } else {
      statuses.set(tribeId, 'none');
    }
  }
  return statuses;
}
