// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { NostrEvent } from '@nostrify/nostrify';
import {
  authorizedRejections, isTribeCreator, isTribeModerator, joinRequestQueue, tribeIdOf, tribeMembers,
  tribeRequestStatuses, tribeRoleLabel, tribeRoleOf, withMemberRole,
} from './tribes';

// Unsigned stand-ins: these helpers only read fields, they never verify.
const key = (letter: string) => letter.repeat(64);
const CREATOR = key('a');
const MODERATOR = key('b');
const MEMBER = key('c');
const APPLICANT = key('d');
const STRANGER = key('e');

let serial = 0;
function event(fields: Partial<NostrEvent> & Pick<NostrEvent, 'kind' | 'pubkey'>): NostrEvent {
  serial += 1;
  return { id: String(serial).padStart(64, '0'), content: '', tags: [], created_at: 1000 + serial, sig: '', ...fields };
}

/** A tribe whose creator has no `p` tag of their own. */
function tribe(tags: string[][] = []): NostrEvent {
  return event({
    kind: 34550, pubkey: CREATOR,
    tags: [['d', 'garden'], ['name', 'Garden'], ['p', MODERATOR, '', 'moderator'], ['p', MEMBER, '', 'member'], ...tags],
  });
}

const request = (pubkey: string, of: NostrEvent, extra: Partial<NostrEvent> = {}) =>
  event({ kind: 9021, pubkey, tags: [['h', tribeIdOf(of)], ['p', of.pubkey]], ...extra });
const rejection = (by: string, rejected: string, of: NostrEvent, extra: Partial<NostrEvent> = {}) =>
  event({ kind: 9022, pubkey: by, tags: [['h', tribeIdOf(of)], ['p', rejected]], ...extra });

describe('tribe roles', () => {
  it('counts the creator as a member and admin without a self tag', () => {
    const garden = tribe();
    expect(tribeMembers(garden).get(CREATOR)).toBe('admin');
    expect(tribeRoleOf(garden, CREATOR)).toBe('admin');
    expect(isTribeCreator(garden, CREATOR)).toBe(true);
    expect(isTribeModerator(garden, CREATOR)).toBe(true);
  });

  it('names each role, and names the creator apart from other admins', () => {
    const garden = tribe([['p', key('f'), '', 'admin'], ['p', key('9'), '', 'event_creator']]);
    expect(tribeRoleLabel(garden, CREATOR)).toBe('Creator');
    expect(tribeRoleLabel(garden, key('f'))).toBe('Admin');
    expect(tribeRoleLabel(garden, MODERATOR)).toBe('Moderator');
    expect(tribeRoleLabel(garden, key('9'))).toBe('Event creator');
    expect(tribeRoleLabel(garden, MEMBER)).toBe('Member');
    expect(tribeRoleLabel(garden, STRANGER)).toBeUndefined();
    expect(tribeRoleLabel(garden, undefined)).toBeUndefined();
  });

  it('an admin who is not the creator is not the creator', () => {
    const garden = tribe([['p', key('f'), '', 'admin']]);
    expect(isTribeCreator(garden, key('f'))).toBe(false);
    expect(isTribeModerator(garden, key('f'))).toBe(true);
  });
});

describe('join rejections', () => {
  it('counts rejections from the creator and moderators only', () => {
    const garden = tribe();
    const events = [
      rejection(STRANGER, APPLICANT, garden),
      rejection(MEMBER, APPLICANT, garden),
      rejection(APPLICANT, key('f'), garden),
    ];
    expect(authorizedRejections(garden, events).size).toBe(0);

    const byModerator = rejection(MODERATOR, APPLICANT, garden);
    expect(authorizedRejections(garden, [...events, byModerator]).get(APPLICANT)).toBe(byModerator);
    const byCreator = rejection(CREATOR, APPLICANT, garden);
    expect(authorizedRejections(garden, [byCreator]).get(APPLICANT)).toBe(byCreator);
  });

  it('ignores rejections for another tribe, even one with the same d tag', () => {
    const garden = tribe();
    const lookalike = event({ kind: 34550, pubkey: STRANGER, tags: [['d', 'garden'], ['name', 'Garden']] });
    expect(tribeIdOf(lookalike)).not.toBe(tribeIdOf(garden));
    // The stranger moderates their own tribe, not this one.
    expect(authorizedRejections(garden, [rejection(STRANGER, APPLICANT, lookalike)]).size).toBe(0);
    expect(authorizedRejections(garden, [rejection(CREATOR, APPLICANT, lookalike)]).size).toBe(0);
  });

  it('stops counting a rejection when its signer is no longer a moderator', () => {
    const before = tribe();
    const events = [rejection(MODERATOR, APPLICANT, before)];
    const after = { ...before, tags: withMemberRole(before.tags, MODERATOR, 'member') };
    expect(authorizedRejections(before, events).has(APPLICANT)).toBe(true);
    expect(authorizedRejections(after, events).has(APPLICANT)).toBe(false);
  });
});

describe('the admin queue', () => {
  it('sorts requests into pending and rejected, one row per person', () => {
    const garden = tribe();
    const other = key('f');
    const older = request(APPLICANT, garden);
    const newer = request(APPLICANT, garden, { content: 'Second try' });
    const rejectedRequest = request(other, garden);
    const events = [older, newer, rejectedRequest, rejection(CREATOR, other, garden), rejection(STRANGER, APPLICANT, garden)];

    const queue = joinRequestQueue(garden, events, CREATOR);
    // The unauthorized rejection of the applicant is ignored: they are still pending.
    expect(queue.pending).toEqual([newer]);
    expect(queue.rejected.map(row => row.pubkey)).toEqual([other]);
    expect(queue.rejected[0].request).toBe(rejectedRequest);
  });

  it('leaves current members out of both lists, whatever old events say', () => {
    const garden = tribe();
    const events = [request(MEMBER, garden), rejection(CREATOR, MEMBER, garden), request(CREATOR, garden)];
    expect(joinRequestQueue(garden, events, CREATOR)).toEqual({ pending: [], rejected: [] });
  });

  it('never offers the viewer their own rejection to approve', () => {
    const garden = tribe();
    // A moderator who was demoted after rejecting themselves is the edge this guards.
    const events = [rejection(CREATOR, APPLICANT, garden)];
    expect(joinRequestQueue(garden, events, APPLICANT).rejected).toEqual([]);
    expect(joinRequestQueue(garden, events, CREATOR).rejected).toHaveLength(1);
  });

  it('keeps a rejected person whose request the relays no longer return', () => {
    const garden = tribe();
    const [row] = joinRequestQueue(garden, [rejection(MODERATOR, APPLICANT, garden)], CREATOR).rejected;
    expect(row.pubkey).toBe(APPLICANT);
    expect(row.request).toBeUndefined();
  });

  it('breaks equal timestamps by the lower id, so every reader agrees', () => {
    const garden = tribe();
    const first = request(APPLICANT, garden, { id: '1'.repeat(64), created_at: 5000 });
    const second = request(APPLICANT, garden, { id: '2'.repeat(64), created_at: 5000 });
    expect(joinRequestQueue(garden, [second, first]).pending).toEqual([first]);
    expect(joinRequestQueue(garden, [first, second]).pending).toEqual([first]);
  });
});

describe("a person's request status", () => {
  it('ranks membership over rejection over request', () => {
    const garden = tribe();
    const id = tribeIdOf(garden);
    const status = (events: NostrEvent[], pubkey = APPLICANT, of = garden) =>
      tribeRequestStatuses([of], events, pubkey).get(id);

    expect(status([])).toBe('none');
    expect(status([request(APPLICANT, garden)])).toBe('pending');
    expect(status([request(APPLICANT, garden), rejection(MODERATOR, APPLICANT, garden)])).toBe('rejected');
    // Anyone can publish a 9022; one from a non-moderator changes nothing.
    expect(status([request(APPLICANT, garden), rejection(STRANGER, APPLICANT, garden)])).toBe('pending');

    // Approved after being rejected: the definition as it is now decides.
    const approved = { ...garden, tags: withMemberRole(garden.tags, APPLICANT, 'member') };
    expect(status([request(APPLICANT, garden), rejection(MODERATOR, APPLICANT, garden)], APPLICANT, approved)).toBe('none');
    expect(status([request(CREATOR, garden), rejection(MODERATOR, CREATOR, garden)], CREATOR)).toBe('none');
  });

  it('keeps tribes apart by full address, not by name or d tag', () => {
    const garden = tribe();
    const lookalike = event({ kind: 34550, pubkey: STRANGER, tags: [['d', 'garden'], ['name', 'Garden']] });
    const statuses = tribeRequestStatuses([garden, lookalike], [request(APPLICANT, lookalike)], APPLICANT);
    expect(statuses.get(tribeIdOf(garden))).toBe('none');
    expect(statuses.get(tribeIdOf(lookalike))).toBe('pending');
  });
});
