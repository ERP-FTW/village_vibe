// First: lets the real signing code run under jsdom (see the file).
import '@/test/signingInJsdom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import type { NostrEvent } from '@nostrify/nostrify';
import { FakeRelay } from '@/test/fakeRelay';
import { FakeRelayApp } from '@/test/FakeRelayApp';
import { createTestAccount, saveLogins, type TestAccount } from '@/test/accounts';
import { EventView } from '@/components/events/EventView';
import { newTribeTags, withMemberRole } from '@/lib/tribes';
import { tribeLinkTags } from '@/lib/contentTags';
import { isEventCanceled, seriesDTag, seriesTags, zonedStart } from '@/lib/eventSeries';

/**
 * Editing and canceling dates of a series, and the "Other dates" control, against a fake
 * relay. The series was created in Detroit; the person editing is somewhere else (the
 * process runs in Berlin time). A is the organizer and the tribe's creator, B and C are
 * members. Every check on a write reads the signed events the relay accepted.
 */

process.env.TZ = 'Europe/Berlin';

const STORAGE_KEY = 'test:series-edit';
const DETROIT = 'America/Detroit';
const TOKEN = 'abc123def456';
// Weekly, 2 pm Detroit. The clocks change there on March 14, between dates 2 and 3.
const DATES = ['2027-03-06', '2027-03-13', '2027-03-20', '2027-03-27'];
const CREATED = 1_790_000_000;

let relay: FakeRelay;
let A: TestAccount;
let B: TestAccount;
let C: TestAccount;
let user: UserEvent;

const tag = (event: NostrEvent, name: string) => event.tags.find(([key]) => key === name)?.[1];
const eventId = (ordinal: number) => `${A.pubkey}:${seriesDTag(TOKEN, ordinal)}`;
const address = (ordinal: number) => `36959:${eventId(ordinal)}`;
const startAt = (date: string, time: string) => zonedStart(date, time, DETROIT).timestamp;
const utc = (event: NostrEvent) => new Date(Number(tag(event, 'start')) * 1000).toISOString().slice(0, 16);

function occurrence(ordinal: number, overrides: { title?: string; extra?: string[][]; visibility?: string } = {}): NostrEvent {
  const start = startAt(DATES[ordinal - 1], '14:00');
  return A.sign({
    kind: 36959, content: 'Bring what is broken.', created_at: CREATED,
    tags: [
      ['d', seriesDTag(TOKEN, ordinal)], ...tribeLinkTags(`${A.pubkey}:garden`), ['title', overrides.title ?? 'Repair café'],
      ['start', String(start)], ['place', 'Near the library'], ['visibility', overrides.visibility ?? 'public'],
      ['alt', 'Community event for local participation'], ['end', String(start + 2 * 3600)], ['etype', 'meetup'],
      ...seriesTags({ token: TOKEN, ordinal, total: 4 }, DETROIT), ...(overrides.extra ?? []),
    ],
  });
}

function seedSeries(which = [1, 2, 3, 4]): Record<number, NostrEvent> {
  const garden = A.sign({
    kind: 34550, content: '', created_at: CREATED - 100,
    tags: [B, C].reduce(
      (tags, member) => withMemberRole(tags, member.pubkey, 'member'),
      newTribeTags({ dTag: 'garden', creator: A.pubkey, name: 'Garden', listed: true, open: true }),
    ),
  });
  const records: Record<number, NostrEvent> = {};
  for (const ordinal of which) {
    // Date 2 was changed on its own: another title, and a tag this app does not know.
    records[ordinal] = ordinal === 2 ? occurrence(2, { title: 'Repair café: bikes', extra: [['sponsor', 'Acme']] }) : occurrence(ordinal);
  }
  relay.seed(
    garden, ...Object.values(records),
    B.sign({ kind: 0, content: JSON.stringify({ name: 'Bea' }), tags: [], created_at: CREATED }),
    C.sign({ kind: 0, content: JSON.stringify({ name: 'Cy' }), tags: [], created_at: CREATED }),
  );
  return records;
}

function mount(ordinal: number, viewer: TestAccount = A) {
  saveLogins(STORAGE_KEY, [viewer]);
  return render(
    <FakeRelayApp relay={relay} storageKey={STORAGE_KEY}>
      <EventView eventId={eventId(ordinal)} />
    </FakeRelayApp>,
  );
}

async function manage(item: string) {
  await user.click(await screen.findByRole('button', { name: 'Manage' }));
  await user.click(await screen.findByRole('menuitem', { name: item }));
}
const field = (label: RegExp) => within(screen.getByRole('dialog')).getByLabelText(label);
const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
const written = () => relay.acceptedOfKind(36959);
const stored = (ordinal: number) => relay.all().find(event => event.kind === 36959 && event.pubkey === A.pubkey && tag(event, 'd') === seriesDTag(TOKEN, ordinal))!;
const affectedDates = () => within(screen.getByRole('list', { name: 'Affected dates' })).getAllByRole('listitem').map(item => item.textContent);

beforeEach(() => {
  localStorage.clear();
  user = userEvent.setup();
  relay = new FakeRelay();
  [A, B, C] = [createTestAccount(), createTestAccount(), createTestAccount()];
});
afterEach(cleanup);

describe('editing a date of a series', () => {
  it('"This date" rewrites one address, keeps the rest of the record, and keeps legacy replies and sign-ups', async () => {
    const records = seedSeries();
    // Written by older clients: they name the signed revision, not the event's address.
    relay.seed(
      C.sign({ kind: 1, content: 'LEGACY-REPLY is there parking?', created_at: CREATED + 10, tags: [['e', records[3].id]] }),
      A.sign({
        kind: 38403, content: '', created_at: CREATED + 11,
        tags: [['d', 'item-legacy'], ['e', records[3].id, '', 'root'], ['title', 'Soldering iron'], ['quantity', '1'], ['status', 'needed']],
      }),
    );
    mount(3);
    expect(await screen.findByText('1 item needed')).toBeInTheDocument();

    await manage('Edit event');
    await screen.findByRole('dialog', { name: 'Edit Event' });
    // Shown in the series' zone, although this browser is in Berlin (where it is 7 pm).
    expect(field(/^Date/)).toHaveValue('2027-03-20');
    expect(field(/^Time/)).toHaveValue('14:00');
    expect(screen.getByText(/Times are local to America\/Detroit/)).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'This date' })).toBeChecked();
    expect(affectedDates()).toEqual(['Sat, Mar 20, 2027']);
    // An edit never offers to message anyone.
    expect(screen.queryByLabelText(/Details for invitees/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/^Repeat/)).not.toBeInTheDocument();

    await user.clear(field(/Event Title/));
    await user.type(field(/Event Title/), 'Repair café: sewing');
    fireEvent.change(field(/^Date/), { target: { value: '2027-03-21' } });
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await closed();

    expect(written()).toHaveLength(1);
    const [edited] = written();
    expect(edited.pubkey).toBe(A.pubkey);
    expect(tag(edited, 'd')).toBe(seriesDTag(TOKEN, 3));
    expect(tag(edited, 'title')).toBe('Repair café: sewing');
    // The new day at the same local time in Detroit.
    expect(utc(edited)).toBe('2027-03-21T18:00');
    expect(Number(tag(edited, 'end')) - Number(tag(edited, 'start'))).toBe(2 * 3600);
    expect(edited.created_at).toBeGreaterThan(records[3].created_at);
    expect(edited.tags).toContainEqual(['supersedes', records[3].id]);
    const kept = (event: NostrEvent) => event.tags.filter(([name]) => !['title', 'start', 'end', 'supersedes'].includes(name));
    expect(kept(edited)).toEqual(kept(records[3]));
    // The other dates are the same signed records.
    for (const ordinal of [1, 2, 4]) expect(stored(ordinal).id).toBe(records[ordinal].id);
    // Nothing else was sent: no invitation, no message.
    expect(relay.accepted).toHaveLength(1);

    // The page shows the new revision, and still finds what pointed at the old one.
    expect(await screen.findByRole('heading', { name: 'Repair café: sewing' })).toBeInTheDocument();
    expect(await screen.findByText('1 item needed')).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: /Discussion/ }));
    expect(await screen.findByText(/LEGACY-REPLY is there parking\?/)).toBeInTheDocument();
  });

  it('"This and future dates" gives each date the new time on its own day, and leaves earlier dates alone', async () => {
    const records = seedSeries();
    relay.seed(B.sign({
      kind: 31925, content: '', created_at: CREATED + 20,
      tags: [['d', `rsvp-${eventId(2)}-${B.pubkey}`], ['a', address(2)], ['e', records[2].id], ['p', A.pubkey], ['status', 'accepted']],
    }));
    mount(2);
    await manage('Edit event');
    await screen.findByRole('dialog', { name: 'Edit Event' });
    await user.click(screen.getByRole('radio', { name: 'This and future dates' }));
    await waitFor(() => expect(affectedDates()).toEqual(['Sat, Mar 13, 2027', 'Sat, Mar 20, 2027', 'Sat, Mar 27, 2027']));
    // A day belongs to one date: it cannot be set for several at once.
    expect(field(/^Date/)).toBeDisabled();

    fireEvent.change(field(/^Time/), { target: { value: '16:00' } });
    await user.click(screen.getByRole('button', { name: 'Save 3 dates' }));
    await closed();

    expect(written().map(event => tag(event, 'd'))).toEqual([2, 3, 4].map(ordinal => seriesDTag(TOKEN, ordinal)));
    // 4 pm in Detroit: UTC-5 on March 13, UTC-4 after the clocks change.
    expect(written().map(utc)).toEqual(['2027-03-13T21:00', '2027-03-20T20:00', '2027-03-27T20:00']);
    expect(stored(1).id).toBe(records[1].id);
    // What date 2 had changed on its own is still there.
    expect(tag(stored(2), 'title')).toBe('Repair café: bikes');
    expect(stored(2).tags).toContainEqual(['sponsor', 'Acme']);
    expect(written().every(event => event.tags.some(([name]) => name === 'series') && tag(event, 'start_tzid') === DETROIT)).toBe(true);

    // The RSVP was made to the address, so it is still this date's.
    expect(await screen.findByText('Bea')).toBeInTheDocument();
  });

  it('"Entire series" changes every date that was read and says which one was not', async () => {
    const records = seedSeries([1, 2, 3]);
    mount(1);
    await manage('Edit event');
    await screen.findByRole('dialog', { name: 'Edit Event' });
    await user.click(screen.getByRole('radio', { name: 'Entire series' }));
    await waitFor(() => expect(affectedDates()).toHaveLength(3));
    expect(screen.getByRole('list', { name: 'Dates that will not be changed' })).toHaveTextContent(
      'Date 4 of 4 was not found on the current relays. It will be left as it is.');

    await user.clear(field(/Location \(public\)/));
    await user.type(field(/Location \(public\)/), 'The old fire station');
    await user.click(screen.getByRole('button', { name: 'Save 3 dates' }));
    await closed();

    expect(written()).toHaveLength(3);
    for (const ordinal of [1, 2, 3]) {
      expect(tag(stored(ordinal), 'place')).toBe('The old fire station');
      expect(tag(stored(ordinal), 'start')).toBe(tag(records[ordinal], 'start'));
      expect(stored(ordinal).tags).toContainEqual(['supersedes', records[ordinal].id]);
    }
    expect(tag(stored(2), 'title')).toBe('Repair café: bikes');
  });

  it('shows which dates were saved when one fails, and retries only the rest', async () => {
    seedSeries();
    mount(1);
    await manage('Edit event');
    await screen.findByRole('dialog', { name: 'Edit Event' });
    await user.click(screen.getByRole('radio', { name: 'Entire series' }));
    await waitFor(() => expect(affectedDates()).toHaveLength(4));
    await user.type(field(/Short Summary/), 'Mend, do not spend');

    let refusals = 0;
    relay.beforeEvent = (event) => {
      if (event.kind === 36959 && tag(event, 'd') === seriesDTag(TOKEN, 2) && refusals++ === 0) throw new Error('blocked: relay unavailable');
    };
    await user.click(screen.getByRole('button', { name: 'Save 4 dates' }));
    const panel = await within(screen.getByRole('dialog')).findByRole('status');
    expect(panel).toHaveTextContent('1 of 4 dates changed.');
    expect(within(panel).getAllByRole('listitem').map(row => row.textContent)).toEqual([
      'Sat, Mar 6, 2027: changed',
      'Sat, Mar 13, 2027: not changed (blocked: relay unavailable)',
      'Sat, Mar 20, 2027: not attempted',
      'Sat, Mar 27, 2027: not attempted',
    ]);

    await user.click(within(panel).getByRole('button', { name: 'Retry the rest' }));
    await closed();
    // Date 1 was written once; the other three once each on the retry.
    expect(written().map(event => tag(event, 'd')?.slice(-3))).toEqual(['001', '002', '003', '004']);
    expect([1, 2, 3, 4].every(ordinal => tag(stored(ordinal), 'summary') === 'Mend, do not spend')).toBe(true);
  });

  it('writes nothing when nothing was changed', async () => {
    seedSeries();
    mount(1);
    await manage('Edit event');
    await screen.findByRole('dialog', { name: 'Edit Event' });
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await closed();
    expect(relay.accepted).toEqual([]);
  });
});

describe('canceling a date of a series', () => {
  it('marks one date canceled, closes RSVP and check-in on it, and keeps its history', async () => {
    const records = seedSeries();
    relay.seed(B.sign({
      kind: 31925, content: 'See you there', created_at: CREATED + 20,
      tags: [['d', `rsvp-${eventId(2)}-${B.pubkey}`], ['a', address(2)], ['e', records[2].id], ['p', A.pubkey], ['status', 'accepted']],
    }));
    const { unmount } = mount(2);
    await manage('Cancel event');
    const dialog = await screen.findByRole('dialog', { name: 'Cancel Event' });
    expect(within(dialog).getByRole('radio', { name: 'This date' })).toBeChecked();
    expect(affectedDates()).toEqual(['Sat, Mar 13, 2027']);

    // Backing out writes nothing.
    await user.click(within(dialog).getByRole('button', { name: 'Keep event' }));
    await closed();
    expect(relay.accepted).toEqual([]);

    await manage('Cancel event');
    await user.click(within(await screen.findByRole('dialog', { name: 'Cancel Event' })).getByRole('button', { name: 'Cancel event' }));
    await closed();

    expect(written()).toHaveLength(1);
    const [canceled] = written();
    expect(tag(canceled, 'd')).toBe(seriesDTag(TOKEN, 2));
    expect(canceled.tags).toContainEqual(['status', 'canceled']);
    expect(canceled.tags.filter(([name]) => !['status', 'supersedes'].includes(name))).toEqual(records[2].tags);
    for (const ordinal of [1, 3, 4]) expect(isEventCanceled(stored(ordinal))).toBe(false);

    // The page: canceled, nothing new to sign up for, history still there.
    expect(await screen.findByText('Canceled')).toBeInTheDocument();
    expect(await screen.findByText('Check-in is closed: this event was canceled.')).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /Check-In/ })).not.toBeInTheDocument();
    expect(await screen.findByText('Bea')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Manage' }));
    expect(screen.queryByRole('menuitem', { name: 'Cancel event' })).not.toBeInTheDocument();
    unmount();

    // A guest who had answered sees their answer and no way to change it.
    mount(2, B);
    const card = await screen.findByRole('region', { name: 'RSVP' });
    await waitFor(() => expect(card).toHaveTextContent('This event was canceled. RSVPs are closed.'));
    await waitFor(() => expect(card).toHaveTextContent('Your RSVP: ✅ Going'));
    expect(within(card).queryByRole('button')).not.toBeInTheDocument();
  });

  it('cancels this and the following dates together', async () => {
    seedSeries();
    mount(3);
    await manage('Cancel event');
    const dialog = await screen.findByRole('dialog', { name: 'Cancel Event' });
    await user.click(within(dialog).getByRole('radio', { name: 'This and future dates' }));
    await waitFor(() => expect(affectedDates()).toEqual(['Sat, Mar 20, 2027', 'Sat, Mar 27, 2027']));
    await user.click(within(dialog).getByRole('button', { name: 'Cancel 2 dates' }));
    await closed();
    expect([1, 2, 3, 4].map(ordinal => isEventCanceled(stored(ordinal)))).toEqual([false, false, true, true]);
  });
});

describe('the other dates of a series', () => {
  it('reads them only when opened, with one author-scoped lookup, and lists what this viewer is shown', async () => {
    const records = seedSeries([1, 2, 3]);
    relay.seed(
      // Date 4 was made invite-only, for B.
      occurrence(4, { visibility: 'private', extra: [['p', B.pubkey]] }),
      // A moderator hid date 3.
      A.sign({ kind: 1985, content: '', created_at: CREATED + 5, tags: [['L', 'village-vibe'], ['l', 'tribe-hidden', 'village-vibe'], ['a', address(3)]] }),
      // Someone else reuses the token and an address of the series.
      B.sign({ ...records[2], kind: 36959, created_at: CREATED + 6, tags: records[2].tags.map(entry => (entry[0] === 'title' ? ['title', 'IMPOSTOR'] : entry)) }),
    );
    mount(1, C);
    const control = await screen.findByRole('button', { name: /Other dates/ });
    expect(control).toHaveTextContent('date 1 of 4 in a series');
    const seriesReads = () => relay.reads.filter(filters => filters.some(filter => (filter['#d']?.length ?? 0) > 1));
    expect(seriesReads()).toEqual([]);

    await user.click(control);
    const list = await screen.findByRole('list', { name: 'Dates of this series' });
    expect(seriesReads()).toEqual([[{
      kinds: [36959], authors: [A.pubkey], limit: 4,
      '#d': [1, 2, 3, 4].map(ordinal => seriesDTag(TOKEN, ordinal)),
    }]]);
    // No read anywhere asks relays for a multi-letter tag.
    expect(relay.reads.flat().some(filter => Object.keys(filter).some(key => key.startsWith('#') && key.length > 2))).toBe(false);

    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('This date');
    expect(within(rows[1]).getByRole('link')).toHaveAttribute('href', `/event/${eventId(2)}`);
    expect(list).not.toHaveTextContent('IMPOSTOR');
    expect(screen.getByText(/Showing 2 of 4 dates/)).toBeInTheDocument();
  });

  it('shows nothing, and reads nothing more, for an event that is not in a series', async () => {
    const single = A.sign({
      kind: 36959, content: '', created_at: CREATED,
      tags: [['d', 'event-1-single'], ...tribeLinkTags(`${A.pubkey}:garden`), ['title', 'One-off'], ['start', String(startAt('2027-03-06', '14:00'))], ['place', 'Here'], ['visibility', 'public'], ['etype', 'meetup']],
    });
    relay.seed(single);
    saveLogins(STORAGE_KEY, [C]);
    render(<FakeRelayApp relay={relay} storageKey={STORAGE_KEY}><EventView eventId={`${A.pubkey}:event-1-single`} /></FakeRelayApp>);
    await screen.findByRole('heading', { name: 'One-off' });
    expect(screen.queryByRole('button', { name: /Other dates/ })).not.toBeInTheDocument();
  });

  it('keeps an RSVP with the date it was made for', async () => {
    seedSeries();
    mount(3, B);
    const card = await screen.findByRole('region', { name: 'RSVP' });
    await user.click(await within(card).findByRole('button', { name: 'Going' }));
    await waitFor(() => expect(relay.acceptedOfKind(31925)).toHaveLength(1));
    const [rsvp] = relay.acceptedOfKind(31925);
    expect(rsvp.tags).toContainEqual(['a', address(3)]);
    expect(tag(rsvp, 'd')).toBe(`rsvp-${eventId(3)}-${B.pubkey}`);
    // Nothing about the other dates was read as an answer for them.
    expect(relay.all().filter(event => event.kind === 31925 && event.tags.some(([name, value]) => name === 'a' && value !== address(3)))).toEqual([]);
  });
});
