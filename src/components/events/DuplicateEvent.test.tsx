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

/**
 * "Duplicate event" on the event page, against a fake relay. A hosts the events; B is a
 * guest of the original and C is invited to the copy. Every check on a write reads what the
 * relay accepted.
 */

const STORAGE_KEY = 'test:duplicate';
const NOW = Math.floor(Date.now() / 1000);
// Last year, at 18:30 local time.
const PAST = Math.floor(new Date(new Date().getFullYear() - 1, 5, 7, 18, 30).getTime() / 1000);

let relay: FakeRelay;
let A: TestAccount;
let B: TestAccount;
let C: TestAccount;
let user: UserEvent;

const gardenId = () => `${A.pubkey}:garden`;
const garden = () => A.sign({
  kind: 34550, content: '', created_at: NOW - 400,
  tags: newTribeTags({ dTag: 'garden', creator: A.pubkey, name: 'Garden', listed: true, open: true }),
});

/** A private potluck in the past, with what other people did around it. */
function potluckWithHistory() {
  const potluck = A.sign({
    kind: 36959, content: 'Bring a dish to share.', created_at: PAST - 5000,
    tags: [
      ['d', 'potluck-2019'], ...tribeLinkTags(gardenId()), ['title', 'Harvest potluck'], ['summary', 'Autumn table'],
      ['start', String(PAST)], ['end', String(PAST + 2 * 3600)], ['place', 'Near the library'],
      ['visibility', 'private'], ['p', B.pubkey], ['etype', 'potluck'],
      ['food', 'Salad'], ['food', 'Dessert'], ['food', 'Bread'], ['diet_notes', 'Nut free'],
      ['village', 'riverside'], ['sponsor', 'Acme'],
    ],
  });
  const address = `36959:${A.pubkey}:potluck-2019`;
  const rsvp = B.sign({
    kind: 31925, content: 'Count me in', created_at: PAST - 4000,
    tags: [['d', `rsvp-${A.pubkey}:potluck-2019-${B.pubkey}`], ['a', address], ['e', potluck.id], ['p', A.pubkey], ['status', 'accepted']],
  });
  const comment = B.sign({ kind: 1, content: 'What time?', created_at: PAST - 3900, tags: [['a', address], ['e', potluck.id]] });
  const item = A.sign({
    kind: 38403, content: '', created_at: PAST - 3800,
    tags: [['d', 'item-1'], ['a', address], ['e', potluck.id, '', 'root'], ['title', 'Plates'], ['quantity', '20'], ['status', 'needed']],
  });
  const promotion = A.sign({
    kind: 1985, content: '', created_at: PAST - 3700,
    tags: [['L', 'village-vibe'], ['l', 'village-promoted', 'village-vibe'], ['a', address], ['village', 'riverside']],
  });
  return { potluck, history: [rsvp, comment, item, promotion] };
}

function mount(eventId: string) {
  saveLogins(STORAGE_KEY, [A]);
  return render(
    <FakeRelayApp relay={relay} storageKey={STORAGE_KEY}>
      <EventView eventId={eventId} />
    </FakeRelayApp>,
  );
}

async function chooseDuplicate() {
  await user.click(await screen.findByRole('button', { name: 'Manage' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Duplicate event' }));
}
const form = () => screen.findByRole('dialog', { name: 'Duplicate Event' });
const field = (label: RegExp) => screen.getByLabelText(label);
const written = () => relay.accepted.filter(event => event.kind !== 1059);
const tag = (event: NostrEvent, name: string) => event.tags.find(([key]) => key === name)?.[1];

beforeEach(() => {
  localStorage.clear();
  user = userEvent.setup();
  relay = new FakeRelay();
  [A, B, C] = [createTestAccount(), createTestAccount(), createTestAccount()];
});
afterEach(cleanup);

describe('duplicating an event', () => {
  it('prefills a private potluck, writes nothing until Create Event, and publishes one new event', async () => {
    const { potluck, history } = potluckWithHistory();
    relay.seed(garden(), potluck, ...history);
    mount(`${A.pubkey}:potluck-2019`);

    await chooseDuplicate();
    const dialog = await form();

    // The public listing is copied; the date, the invitees and the private text are not.
    expect(field(/Event Title/)).toHaveValue('Harvest potluck');
    expect(field(/Short Summary/)).toHaveValue('Autumn table');
    expect(field(/^Description/)).toHaveValue('Bring a dish to share.');
    expect(field(/Location \(public\)/)).toHaveValue('Near the library');
    expect(field(/^Date/)).toHaveValue('');
    expect(field(/^Time/)).toHaveValue('18:30');
    expect(field(/Duration/)).toHaveValue(120);
    expect(within(dialog).getByRole('checkbox', { name: /Potluck/ })).toBeChecked();
    for (const slot of ['Salad', 'Dessert', 'Bread']) expect(within(dialog).getByText(slot)).toBeInTheDocument();
    expect(within(dialog).getByRole('radio', { name: /People I invite/ })).toBeChecked();
    expect(within(dialog).queryByRole('list', { name: /^Invited/ })).not.toBeInTheDocument();
    expect(field(/Exact location/)).toHaveValue('');
    expect(field(/Details for invitees/)).toHaveValue('');
    expect(relay.accepted).toEqual([]);

    // Change the draft and cancel: nothing is written, and reopening starts from the source again.
    await user.clear(field(/Event Title/));
    await user.type(field(/Event Title/), 'Scrapped');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(relay.accepted).toEqual([]);

    await chooseDuplicate();
    await form();
    expect(field(/Event Title/)).toHaveValue('Harvest potluck');

    // A copy needs its own date, and a private one its own invitees.
    await user.click(screen.getByRole('button', { name: 'Create Event' }));
    expect(relay.accepted).toEqual([]);
    fireEvent.change(field(/^Date/), { target: { value: '2031-06-07' } });
    await user.click(screen.getByRole('button', { name: 'Create Event' }));
    expect(await screen.findByText('Add at least one person to invite.')).toBeInTheDocument();
    expect(relay.accepted).toEqual([]);

    await user.click(field(/Invite people/));
    await user.paste(C.npub);
    // Two taps, one event.
    const create = screen.getByRole('button', { name: 'Create Event' });
    await Promise.all([user.click(create), user.click(create)]);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    const events = written();
    expect(events.map(event => event.kind)).toEqual([36959]);
    const [copy] = events;
    expect(copy.pubkey).toBe(A.pubkey);
    expect(tag(copy, 'd')).not.toBe('potluck-2019');
    expect(tag(copy, 'd')).toMatch(/^event-/);
    expect(tag(copy, 'title')).toBe('Harvest potluck');
    expect(tag(copy, 'start')).toBe(String(Math.floor(new Date('2031-06-07T18:30').getTime() / 1000)));
    expect(Number(tag(copy, 'end')) - Number(tag(copy, 'start'))).toBe(2 * 3600);
    expect(copy.tags).toContainEqual(['a', `34550:${gardenId()}`]);
    expect(copy.tags).toContainEqual(['visibility', 'private']);
    expect(copy.tags.filter(([name]) => name === 'food').map(([, slot]) => slot)).toEqual(['Salad', 'Dessert', 'Bread']);
    expect(copy.tags).toContainEqual(['village', 'riverside']);
    // New invitees only; nothing the form does not know is carried over.
    expect(copy.tags.filter(([name]) => name === 'p')).toEqual([['p', C.pubkey]]);
    expect(copy.tags.some(([name]) => name === 'sponsor')).toBe(false);

    // The original is the same signed record, and nobody's activity moved to the copy.
    expect(relay.all().find(event => tag(event, 'd') === 'potluck-2019')?.id).toBe(potluck.id);
    const copyAddress = `36959:${A.pubkey}:${tag(copy, 'd')}`;
    const pointingAtCopy = relay.all().filter(event => event.id !== copy.id
      && event.tags.some(([name, value]) => (name === 'a' && value === copyAddress) || (name === 'e' && value === copy.id)));
    expect(pointingAtCopy).toEqual([]);
    // The invitation goes to the new invitee and to the host's own history, not to the old guest.
    const wraps = relay.acceptedOfKind(1059);
    expect(wraps.map(wrap => tag(wrap, 'p')).sort()).toEqual([A.pubkey, C.pubkey].sort());
    expect(wraps.some(wrap => tag(wrap, 'p') === B.pubkey)).toBe(false);
  });

  it('lets the host choose the tribe for a calendar event that names none, and suggests Meetup', async () => {
    const calendar = A.sign({
      kind: 31923, content: 'Agenda attached.', created_at: PAST - 5000,
      tags: [['d', 'odoo-42'], ['title', 'Board meeting'], ['start', String(PAST)], ['location', 'Town hall'], ['tribe', 'garden']],
    });
    relay.seed(garden(), calendar);
    mount(`${A.pubkey}:odoo-42`);

    await chooseDuplicate();
    // The legacy `tribe` name is not an address: the host picks among tribes they can publish to.
    const chooser = await screen.findByRole('dialog', { name: 'Duplicate Event' });
    expect(chooser).toHaveTextContent('does not name its tribe by address');
    await user.click(await within(chooser).findByRole('button', { name: /Garden/ }));

    await waitFor(() => expect(field(/Event Title/)).toHaveValue('Board meeting'));
    expect(field(/Location \(public\)/)).toHaveValue('Town hall');
    expect(screen.getByRole('checkbox', { name: /Meetup/ })).toBeChecked();
    expect(relay.accepted).toEqual([]);

    fireEvent.change(field(/^Date/), { target: { value: '2031-06-07' } });
    await user.click(screen.getByRole('button', { name: 'Create Event' }));
    await waitFor(() => expect(written()).toHaveLength(1));
    const [copy] = written();
    expect(copy.kind).toBe(36959);
    expect(copy.tags).toContainEqual(['a', `34550:${gardenId()}`]);
    expect(copy.tags).toContainEqual(['etype', 'meetup']);
    // The calendar record itself is untouched.
    expect(relay.all().filter(event => event.kind === 31923).map(event => event.id)).toEqual([calendar.id]);
  });

  it('offers no form when the host may no longer create events anywhere', async () => {
    // B's tribe, where A is now an ordinary member.
    const orchard = B.sign({
      kind: 34550, content: '', created_at: NOW - 400,
      tags: withMemberRole(newTribeTags({ dTag: 'orchard', creator: B.pubkey, name: 'Orchard', listed: true, open: true }), A.pubkey, 'member'),
    });
    const picnic = A.sign({
      kind: 36959, content: '', created_at: PAST - 5000,
      tags: [['d', 'picnic'], ...tribeLinkTags(`${B.pubkey}:orchard`), ['title', 'Picnic'], ['start', String(PAST)], ['place', 'Orchard'], ['visibility', 'public'], ['etype', 'meetup']],
    });
    relay.seed(orchard, picnic);
    mount(`${A.pubkey}:picnic`);

    await chooseDuplicate();
    const dialog = await screen.findByRole('dialog', { name: 'Duplicate Event' });
    expect(dialog).toHaveTextContent('You can no longer create events in this event’s tribe');
    expect(await within(dialog).findByText('You cannot create events in any tribe with this account.')).toBeInTheDocument();
    expect(screen.queryByLabelText(/Event Title/)).not.toBeInTheDocument();
    expect(relay.accepted).toEqual([]);
  });

  it('is offered to the organizer only', async () => {
    const { potluck } = potluckWithHistory();
    relay.seed(garden(), potluck);
    saveLogins(STORAGE_KEY, [B]);
    render(<FakeRelayApp relay={relay} storageKey={STORAGE_KEY}><EventView eventId={`${A.pubkey}:potluck-2019`} /></FakeRelayApp>);
    await screen.findByRole('heading', { name: 'Harvest potluck' });
    expect(screen.queryByRole('button', { name: 'Manage' })).not.toBeInTheDocument();
  });
});
