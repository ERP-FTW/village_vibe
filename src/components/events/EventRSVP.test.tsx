import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';
import { FakeRelay } from '@/test/fakeRelay';
import { FakeRelayApp } from '@/test/FakeRelayApp';
import { createTestAccount, saveLogins, type TestAccount } from '@/test/accounts';
import { EventView } from '@/components/events/EventView';
import { LoginArea } from '@/components/auth/LoginArea';
import { shortNpub } from '@/lib/npub';
import { newTribeTags } from '@/lib/tribes';
import { tribeLinkTags } from '@/lib/contentTags';

/**
 * The RSVP card on the event page, against a fake relay.
 *
 * A hosts the event. B is a different key that uses the same display name as A. Every
 * check on a write reads the signed event the relay accepted.
 */

const STORAGE_KEY = 'test:rsvp';
const NOW = Math.floor(Date.now() / 1000);

let relay: FakeRelay;
let A: TestAccount;
let B: TestAccount;
let event: NostrEvent;
let eventId: string;
let user: UserEvent;

const profile = (account: TestAccount, name: string) =>
  account.sign({ kind: 0, content: JSON.stringify({ name }), tags: [], created_at: NOW - 500 });

function meetup(kind: 36959 | 31923, start = NOW + 86_400): NostrEvent {
  return A.sign({
    kind, content: 'Bring a dish to share.', created_at: NOW - 300,
    tags: [
      ['d', 'potluck'], ...tribeLinkTags(`${A.pubkey}:garden`), ['title', 'Garden potluck'],
      ['start', String(start)], ['place', 'The shed'], ['visibility', 'public'],
    ],
  });
}

const tribe = () => A.sign({
  kind: 34550, content: '', created_at: NOW - 400,
  tags: newTribeTags({ dTag: 'garden', creator: A.pubkey, name: 'Garden', listed: true, open: true }),
});

/** An RSVP as this app writes it. */
function savedRSVP(account: TestAccount, status: string, content = '', created_at = NOW - 100, of = event): NostrEvent {
  return account.sign({
    kind: 31925, content, created_at,
    tags: [
      ['d', `rsvp-${eventId}-${account.pubkey}`], ['a', `${of.kind}:${eventId}`], ['e', of.id], ['p', of.pubkey],
      ['status', status], ...(status === 'declined' ? [] : [['fb', 'busy']]),
    ],
  });
}

/** The viewer's own lookup (by author), as opposed to the attendee list read. */
const isOwnRead = (filters: NostrFilter[]) => filters.some(filter => filter.kinds?.includes(31925) && !!filter.authors);
const isAttendeeRead = (filters: NostrFilter[]) => filters.some(filter => filter.kinds?.includes(31925) && !filter.authors);

function mount() {
  return render(
    <FakeRelayApp relay={relay} storageKey={STORAGE_KEY}>
      <LoginArea />
      <EventView eventId={eventId} />
    </FakeRelayApp>,
  );
}

const card = () => screen.findByRole('region', { name: 'RSVP' });
const choices = () => screen.queryAllByRole('button', { name: /^(Going|Maybe|Can't Go)$/ });
const rsvps = () => relay.acceptedOfKind(31925);
const statusOf = (rsvp: NostrEvent) => rsvp.tags.find(([name]) => name === 'status')?.[1];

beforeEach(() => {
  localStorage.clear();
  user = userEvent.setup();
  relay = new FakeRelay();
  A = createTestAccount();
  B = createTestAccount();
  event = meetup(36959);
  eventId = `${A.pubkey}:potluck`;
  relay.seed(profile(A, 'Sam'), profile(B, 'Sam'), tribe(), event);
});

afterEach(() => {
  cleanup();
});

describe('where RSVP is', () => {
  it('comes straight after the event header and before everything else, once', async () => {
    saveLogins(STORAGE_KEY, [B]);
    mount();
    const rsvp = await card();
    await waitFor(() => expect(choices()).toHaveLength(3));

    const title = screen.getByRole('heading', { name: 'Garden potluck' });
    const tabs = screen.getByRole('tablist');
    const follows = (first: Element, second: Element) =>
      !!(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(title, rsvp)).toBe(true);
    expect(follows(rsvp, tabs)).toBe(true);
    // The header is the card's previous sibling: nothing sits between them.
    expect(rsvp.previousElementSibling?.contains(title)).toBe(true);

    expect(screen.getAllByRole('region', { name: 'RSVP' })).toHaveLength(1);
    // The rest stays reachable, with attendees shown first.
    expect(screen.getByRole('tab', { name: 'Attendees' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Discussion' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Badges' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Check-In' })).not.toBeInTheDocument();
    expect(screen.getByText('Check In to Event')).toBeInTheDocument();
  });

  it('gives the host the Check-In tab as before', async () => {
    saveLogins(STORAGE_KEY, [A]);
    mount();
    await card();
    expect(await screen.findByRole('tab', { name: 'Check-In' })).toBeInTheDocument();
  });
});

describe('what the card offers', () => {
  it('offers login to a signed-out visitor, and no answers', async () => {
    mount();
    const rsvp = await card();
    expect(within(rsvp).getByText(/log in to rsvp/i)).toBeInTheDocument();
    expect(within(rsvp).getByRole('button', { name: /^log in$/i })).toBeInTheDocument();
    expect(choices()).toEqual([]);
    expect(relay.reads.some(isOwnRead)).toBe(false);
  });

  it('says it is checking, with nothing to tap, until the personal read answers', async () => {
    let release = () => {};
    const gate = new Promise<void>(resolve => { release = resolve; });
    relay.beforeQuery = filters => (isOwnRead(filters) ? gate : undefined);
    saveLogins(STORAGE_KEY, [B]);
    mount();

    const rsvp = await card();
    expect(await within(rsvp).findByText('Checking your RSVP…')).toBeInTheDocument();
    // The attendee list has answered (empty) by now; that is not an answer about B.
    await screen.findByText('No RSVPs yet');
    expect(within(rsvp).queryAllByRole('button')).toEqual([]);

    release();
    await waitFor(() => expect(choices()).toHaveLength(3));
    expect(within(rsvp).queryByText('Checking your RSVP…')).not.toBeInTheDocument();
  });

  it('gives the organizer nothing to tap either while their own answer is being checked', async () => {
    let release = () => {};
    const gate = new Promise<void>(resolve => { release = resolve; });
    relay.beforeQuery = filters => (isOwnRead(filters) ? gate : undefined);
    saveLogins(STORAGE_KEY, [A]);
    mount();

    const rsvp = await card();
    expect(await within(rsvp).findByText('Checking your RSVP…')).toBeInTheDocument();
    await screen.findByText('No RSVPs yet');
    // Not even the organizer's "Private replies from guests" disclosure, with its inbox setup.
    expect(within(rsvp).queryAllByRole('button')).toEqual([]);

    release();
    await waitFor(() => expect(choices()).toHaveLength(3));
    expect(within(rsvp).getByRole('button', { name: 'Private replies from guests' })).toBeInTheDocument();
  });

  it('offers Retry when the personal read fails, never the answers', async () => {
    relay.seed(savedRSVP(B, 'accepted', 'See you there'));
    relay.beforeQuery = (filters) => {
      if (isOwnRead(filters)) throw new Error('relay down');
    };
    saveLogins(STORAGE_KEY, [B]);
    mount();

    const rsvp = await card();
    const retry = await within(rsvp).findByRole('button', { name: 'Retry' });
    expect(choices()).toEqual([]);

    relay.beforeQuery = undefined;
    await user.click(retry);
    expect(await within(rsvp).findByText('✅ Going')).toBeInTheDocument();
    expect(rsvps()).toEqual([]);
  });

  it('restores a saved answer and its note, with Change RSVP instead of the answers', async () => {
    relay.seed(savedRSVP(B, 'accepted', 'Bringing salad'));
    saveLogins(STORAGE_KEY, [B]);
    mount();

    const rsvp = await card();
    expect(await within(rsvp).findByText('✅ Going')).toBeInTheDocument();
    expect(within(rsvp).getByText('“Bringing salad”')).toBeInTheDocument();
    expect(within(rsvp).getByRole('button', { name: 'Change RSVP' })).toBeInTheDocument();
    expect(choices()).toEqual([]);
    // The header badge and the attendee list say the same.
    await screen.findByText('Attendees (1)');
    expect(screen.getAllByText('✅ Going').length).toBeGreaterThan(1);
  });

  it('finds the saved answer even when the attendee list cannot be read', async () => {
    relay.seed(savedRSVP(B, 'tentative'));
    relay.beforeQuery = (filters) => {
      if (isAttendeeRead(filters)) throw new Error('relay down');
    };
    saveLogins(STORAGE_KEY, [B]);
    mount();

    const rsvp = await card();
    expect(await within(rsvp).findByText('🤔 Maybe')).toBeInTheDocument();
    expect(choices()).toEqual([]);
    // The list shows the one answer it knows and says the rest did not load.
    expect(await screen.findByText('Could not load the other attendees.', {}, { timeout: 8000 })).toBeInTheDocument();
    expect(screen.getByText('Attendees (1)')).toBeInTheDocument();
  }, 15_000);

  it('keeps the cutoff for an event that is over', async () => {
    event = meetup(36959, NOW - 3 * 86_400);
    relay = new FakeRelay();
    relay.seed(tribe(), event, savedRSVP(B, 'accepted'));
    saveLogins(STORAGE_KEY, [B]);
    mount();

    const rsvp = await card();
    expect(within(rsvp).getByText('This event has already passed')).toBeInTheDocument();
    expect(await within(rsvp).findByText('✅ Going')).toBeInTheDocument();
    expect(within(rsvp).queryAllByRole('button')).toEqual([]);
  });
});

describe('answering and changing the answer', () => {
  beforeEach(() => saveLogins(STORAGE_KEY, [B]));

  it('sends one RSVP however fast an answer is tapped, in the existing format', async () => {
    mount();
    const rsvp = await card();
    await waitFor(() => expect(choices()).toHaveLength(3));
    await user.type(within(rsvp).getByLabelText(/public note/i), '  Bringing salad  ');

    const going = within(rsvp).getByRole('button', { name: 'Going' });
    fireEvent.click(going);
    fireEvent.click(going);
    fireEvent.click(within(rsvp).getByRole('button', { name: 'Maybe' }));

    await waitFor(() => expect(rsvps()).toHaveLength(1));
    const [sent] = rsvps();
    expect(sent.pubkey).toBe(B.pubkey);
    expect(sent.content).toBe('Bringing salad');
    expect(sent.tags).toEqual(expect.arrayContaining([
      ['d', `rsvp-${eventId}-${B.pubkey}`], ['a', `36959:${eventId}`], ['e', event.id], ['p', A.pubkey],
      ['status', 'accepted'], ['fb', 'busy'],
    ]));

    expect(await within(rsvp).findByText('✅ Going')).toBeInTheDocument();
    expect(within(rsvp).getByText('“Bringing salad”')).toBeInTheDocument();
    await screen.findByText('Attendees (1)');
    await waitFor(() => expect(choices()).toEqual([]));
    expect(rsvps()).toHaveLength(1);
  });

  it('prefills the note on edit; Cancel and an unchanged answer send nothing', async () => {
    relay.seed(savedRSVP(B, 'accepted', 'Bringing salad'));
    mount();
    const rsvp = await card();

    await user.click(await within(rsvp).findByRole('button', { name: 'Change RSVP' }));
    const note = within(rsvp).getByLabelText(/public note/i);
    expect(note).toHaveValue('Bringing salad');
    expect(within(rsvp).getByRole('button', { name: 'Going' })).toHaveAttribute('aria-pressed', 'true');

    await user.type(note, ' and bread');
    await user.click(within(rsvp).getByRole('button', { name: 'Cancel' }));
    expect(within(rsvp).getByText('“Bringing salad”')).toBeInTheDocument();
    expect(rsvps()).toEqual([]);

    // The abandoned draft is gone; the saved note is offered again.
    await user.click(within(rsvp).getByRole('button', { name: 'Change RSVP' }));
    expect(within(rsvp).getByLabelText(/public note/i)).toHaveValue('Bringing salad');
    await user.click(within(rsvp).getByRole('button', { name: 'Going' }));
    await screen.findByText('RSVP unchanged');
    expect(within(rsvp).getByRole('button', { name: 'Change RSVP' })).toBeInTheDocument();
    expect(rsvps()).toEqual([]);
    expect(relay.accepted).toEqual([]);
  });

  it('replaces the answer with a newer one that keeps its address, and one attendee', async () => {
    // Saved this very second: the edit must still be newer.
    const saved = savedRSVP(B, 'accepted', 'Bringing salad', NOW + 5);
    relay.seed(saved, savedRSVP(A, 'accepted', '', NOW - 50));
    mount();
    const rsvp = await card();
    await screen.findByText('Attendees (2)');

    await user.click(await within(rsvp).findByRole('button', { name: 'Change RSVP' }));
    await user.click(within(rsvp).getByRole('button', { name: 'Maybe' }));

    await waitFor(() => expect(rsvps()).toHaveLength(1));
    const [edit] = rsvps();
    expect(edit.pubkey).toBe(B.pubkey);
    expect(statusOf(edit)).toBe('tentative');
    // The note that was shown in the form went with it, not an empty one.
    expect(edit.content).toBe('Bringing salad');
    expect(edit.created_at).toBeGreaterThan(saved.created_at);
    expect(edit.tags.find(([name]) => name === 'd')).toEqual(saved.tags.find(([name]) => name === 'd'));
    expect(edit.tags).toContainEqual(['a', `36959:${eventId}`]);

    // Card, header and list agree, and nobody is counted twice.
    expect(await within(rsvp).findByText('🤔 Maybe')).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByText('🤔 Maybe').length).toBeGreaterThan(1));
    expect(screen.getByText('Attendees (2)')).toBeInTheDocument();
    expect(within(rsvp).queryByText('✅ Going')).not.toBeInTheDocument();
    // The relay holds one RSVP for B: the edit replaced the answer at the same address.
    expect(relay.all().filter(stored => stored.kind === 31925 && stored.pubkey === B.pubkey)).toEqual([edit]);
  });

  it('does not report a refused write as saved, and keeps the edit ready to send again', async () => {
    relay.seed(savedRSVP(B, 'accepted', 'Bringing salad'));
    relay.beforeEvent = () => { throw new Error('relay refused'); };
    mount();
    const rsvp = await card();

    await user.click(await within(rsvp).findByRole('button', { name: 'Change RSVP' }));
    const note = within(rsvp).getByLabelText(/public note/i);
    await user.clear(note);
    await user.type(note, 'Running late');
    await user.click(within(rsvp).getByRole('button', { name: "Can't Go" }));

    await screen.findByText(/failed to submit rsvp/i);
    expect(rsvps()).toEqual([]);
    expect(screen.queryByText(/rsvp updated/i)).not.toBeInTheDocument();
    // Still the old answer everywhere, and the edit is still on screen.
    expect(within(rsvp).getByText(/your saved answer is/i)).toHaveTextContent('✅ Going');
    expect(within(rsvp).getByLabelText(/public note/i)).toHaveValue('Running late');
    await waitFor(() => expect(within(rsvp).getByRole('button', { name: "Can't Go" })).toBeEnabled());

    relay.beforeEvent = undefined;
    await user.click(within(rsvp).getByRole('button', { name: "Can't Go" }));
    await waitFor(() => expect(rsvps()).toHaveLength(1));
    expect(statusOf(rsvps()[0])).toBe('declined');
    expect(rsvps()[0].content).toBe('Running late');
    expect(rsvps()[0].tags.some(([name]) => name === 'fb')).toBe(false);
    expect(await within(rsvp).findByText('❌ Not Going')).toBeInTheDocument();
  });

  it('keeps showing an acknowledged answer when the next reads lag behind it', async () => {
    relay.seed(savedRSVP(B, 'accepted'));
    mount();
    const rsvp = await card();
    await user.click(await within(rsvp).findByRole('button', { name: 'Change RSVP' }));

    // The write is acknowledged, but reads keep returning the old answer for now.
    relay.lagging = true;
    const readsBefore = relay.reads.filter(isOwnRead).length;
    await user.click(within(rsvp).getByRole('button', { name: 'Maybe' }));
    await waitFor(() => expect(rsvps()).toHaveLength(1));
    await waitFor(() => expect(relay.reads.filter(isOwnRead).length).toBeGreaterThan(readsBefore));
    await waitFor(() => expect(relay.reads.filter(isAttendeeRead).length).toBeGreaterThan(1));

    expect(await within(rsvp).findByText('🤔 Maybe')).toBeInTheDocument();
    expect(within(rsvp).queryByText('✅ Going')).not.toBeInTheDocument();
    expect(choices()).toEqual([]);
    await waitFor(() => expect(screen.getAllByText('🤔 Maybe').length).toBeGreaterThan(1));
    expect(screen.getByText('Attendees (1)')).toBeInTheDocument();

    // A second quick edit builds on the acknowledged answer, not on the stale read.
    await user.click(within(rsvp).getByRole('button', { name: 'Change RSVP' }));
    await user.click(within(rsvp).getByRole('button', { name: 'Going' }));
    await waitFor(() => expect(rsvps()).toHaveLength(2));
    expect(rsvps()[1].created_at).toBeGreaterThan(rsvps()[0].created_at);
    expect(await within(rsvp).findByText('✅ Going')).toBeInTheDocument();

    relay.catchUp();
    expect(relay.all().filter(stored => stored.kind === 31925)).toEqual([rsvps()[1]]);
  });

  it('answers a legacy calendar event with its own kind in the address', async () => {
    event = meetup(31923);
    relay = new FakeRelay();
    relay.seed(tribe(), event);
    mount();
    const rsvp = await card();
    await waitFor(() => expect(choices()).toHaveLength(3));
    await user.click(within(rsvp).getByRole('button', { name: 'Going' }));

    await waitFor(() => expect(rsvps()).toHaveLength(1));
    expect(rsvps()[0].tags).toContainEqual(['a', `31923:${eventId}`]);
    expect(rsvps()[0].tags).toContainEqual(['d', `rsvp-${eventId}-${B.pubkey}`]);

    // And it is found again on a fresh visit.
    cleanup();
    mount();
    expect(await within(await card()).findByText('✅ Going')).toBeInTheDocument();
  });
});

describe('two accounts with the same name', () => {
  it('never shows one account the other one\'s answer or draft', async () => {
    relay.seed(savedRSVP(A, 'accepted', 'Hosting'));
    saveLogins(STORAGE_KEY, [A, B]);
    mount();
    const rsvp = await card();

    expect(await within(rsvp).findByText('✅ Going')).toBeInTheDocument();
    await user.click(within(rsvp).getByRole('button', { name: 'Change RSVP' }));
    await user.type(within(rsvp).getByLabelText(/public note/i), ' until nine');

    // Switch to B, picked by key: both are called Sam.
    const trigger = screen.getAllByRole('button').find(element => element.getAttribute('aria-haspopup') === 'menu')!;
    await user.click(trigger);
    await user.click(await within(await screen.findByRole('menu')).findByRole('menuitem', { name: new RegExp(shortNpub(B.pubkey)) }));

    // B has not answered: the choices, an empty note, and none of A's words.
    await waitFor(() => expect(choices()).toHaveLength(3));
    expect(within(rsvp).getByLabelText(/public note/i)).toHaveValue('');
    expect(within(rsvp).queryByText(/your saved answer/i)).not.toBeInTheDocument();
    expect(within(rsvp).queryByText(/hosting/i)).not.toBeInTheDocument();
    // A is still the one attendee.
    expect(screen.getByText('Attendees (1)')).toBeInTheDocument();

    await user.click(within(rsvp).getByRole('button', { name: 'Maybe' }));
    await waitFor(() => expect(rsvps()).toHaveLength(1));
    expect(rsvps()[0].pubkey).toBe(B.pubkey);
    expect(rsvps()[0].content).toBe('');
    expect(rsvps()[0].tags).toContainEqual(['d', `rsvp-${eventId}-${B.pubkey}`]);
    // Two keys, two attendees; A's answer is untouched.
    await screen.findByText('Attendees (2)');
    expect(relay.all().filter(stored => stored.kind === 31925 && stored.pubkey === A.pubkey)).toHaveLength(1);
  });
});
