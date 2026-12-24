// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { NostrEvent } from '@nostrify/nostrify';
import { isNewerRSVP, latestRSVPs, nextRSVPTimestamp, rsvpStatusOf } from './rsvp';

const key = (letter: string) => letter.repeat(64);
const ALEX = key('a');
const SAM = key('b');

function rsvp(pubkey: string, status: string, fields: Partial<NostrEvent> = {}): NostrEvent {
  return {
    id: key('5'), pubkey, kind: 31925, created_at: 1000, content: '', sig: '',
    tags: [['d', `rsvp-${pubkey}`], ['a', `36959:${key('f')}:potluck`], ['status', status]],
    ...fields,
  };
}

describe('the latest RSVP per person', () => {
  it('keeps the newest answer of each key', () => {
    const first = rsvp(ALEX, 'accepted', { id: key('1'), created_at: 1000 });
    const second = rsvp(ALEX, 'tentative', { id: key('2'), created_at: 1001 });
    expect(latestRSVPs([first, second])).toEqual([second]);
    expect(latestRSVPs([second, first])).toEqual([second]);
  });

  it('breaks an equal timestamp by the lower event id, whatever the order received', () => {
    const lower = rsvp(ALEX, 'accepted', { id: key('1') });
    const higher = rsvp(ALEX, 'declined', { id: key('2') });
    expect(latestRSVPs([lower, higher])).toEqual([lower]);
    expect(latestRSVPs([higher, lower])).toEqual([lower]);
    expect(isNewerRSVP(lower, higher)).toBe(true);
    expect(isNewerRSVP(higher, lower)).toBe(false);
  });

  it('counts two keys as two people, even when they answer the same way', () => {
    // Nothing here knows names: the same display name on both keys changes nothing.
    const people = latestRSVPs([rsvp(ALEX, 'accepted', { id: key('1') }), rsvp(SAM, 'accepted', { id: key('2') })]);
    expect(people.map(event => event.pubkey).sort()).toEqual([ALEX, SAM]);
  });

  it('counts one key once, whichever d tags its clients used', () => {
    const here = rsvp(ALEX, 'accepted', { id: key('1'), created_at: 1000 });
    const elsewhere = rsvp(ALEX, 'declined', {
      id: key('2'), created_at: 1005, tags: [['d', 'another-client'], ['a', `36959:${key('f')}:potluck`], ['status', 'declined']],
    });
    expect(latestRSVPs([here, elsewhere])).toEqual([elsewhere]);
  });

  it('ignores an RSVP a host published on behalf of someone else', () => {
    const own = rsvp(ALEX, 'declined', { id: key('1'), created_at: 1000 });
    const byHost = rsvp(ALEX, 'accepted', {
      id: key('2'), created_at: 2000, tags: [['d', 'x'], ['status', 'accepted'], ['created_by_host', 'true']],
    });
    expect(latestRSVPs([own, byHost])).toEqual([own]);
    expect(latestRSVPs([byHost])).toEqual([]);
  });
});

describe('replacing an answer', () => {
  it('dates an edit after the answer it replaces, even within the same second', () => {
    const saved = rsvp(ALEX, 'accepted', { created_at: 5000 });
    expect(nextRSVPTimestamp(saved, 5000)).toBe(5001);
    expect(nextRSVPTimestamp(saved, 4990)).toBe(5001);
    expect(nextRSVPTimestamp(saved, 6000)).toBe(6000);
  });

  it('uses the clock for a first answer', () => {
    expect(nextRSVPTimestamp(null, 7000)).toBe(7000);
    expect(nextRSVPTimestamp(undefined, 7000)).toBe(7000);
  });

  it('reads only the answers this app understands', () => {
    expect(rsvpStatusOf(rsvp(ALEX, 'accepted'))).toBe('accepted');
    expect(rsvpStatusOf(rsvp(ALEX, 'tentative'))).toBe('tentative');
    expect(rsvpStatusOf(rsvp(ALEX, 'declined'))).toBe('declined');
    expect(rsvpStatusOf(rsvp(ALEX, 'whatever'))).toBeUndefined();
    expect(rsvpStatusOf(null)).toBeUndefined();
  });
});
